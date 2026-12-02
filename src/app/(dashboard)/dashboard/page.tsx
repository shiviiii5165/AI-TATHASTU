import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { Suspense } from "react";

import { HiddenWidgets, RefreshUntilReady } from "@/components/dashboard/dashboard-client";
import { ConsentScopeNotice } from "@/components/dashboard/consent-scope-notice";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { WidgetErrorBoundary } from "@/components/dashboard/widget-error-boundary";
import { WidgetEmpty, WidgetSkeleton } from "@/components/dashboard/widget-states";
import { WidgetWrapper } from "@/components/dashboard/widget-wrapper";
import { ErisWidget } from "@/components/dashboard/widgets/eris-widget";
import { GithubWidget, type GithubWidgetData } from "@/components/dashboard/widgets/github-widget";
import { priorityLabel, roleLabel } from "@/components/dashboard/widgets/labels";
import { CompletenessWidget, JobMatchesWidget } from "@/components/dashboard/widgets/simple-widgets";
import { MarketGapWidget } from "@/components/dashboard/widgets/market-gap-widget";
import { MatchesWidget } from "@/components/dashboard/widgets/matches-widget";
import { PreviewWidget } from "@/components/dashboard/widgets/preview-widget";
import { SkillGapsWidget } from "@/components/dashboard/widgets/skill-gaps-widget";
import { db } from "@/db";
import { connections, erisScores } from "@/db/schema";
import { ensureContributionCalendar } from "@/lib/connectors/contribution-calendar";
import { requireOnboardedUser } from "@/lib/dal";
import { compose, type ComposedWidget } from "@/lib/dashboard/compose";
import { getWidgetPrefs } from "@/lib/dashboard/prefs";
import type { CompletenessData, ProfileViewDoc } from "@/lib/dashboard/types";
import type { MilestoneSubmission } from "@/lib/roadmap/progress";
import { FolderGit2, Gauge, Target } from "lucide-react";
import { timeAgo } from "@/lib/format";
import { matchesForMentor, type MatchCard } from "@/lib/matches";
import { needsExternalAiScopeUpdate } from "@/lib/consent/catalog";
import { getCurrentConsents } from "@/lib/consent/store";

import { getLiveDashboardData } from "@/lib/dashboard/stats";
import { profileViewRow } from "@/lib/dashboard/view-row";
import { listMilestoneSubmissions } from "@/lib/roadmap/submissions";

export const metadata: Metadata = { title: "Dashboard" };

const SUPPORTED_VIEW_VERSION = 1;
const STALE_AFTER_HOURS = 7 * 24;

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  const { user } = await requireOnboardedUser();
  const isMentor = user.role === "faculty" || user.role === "alumni";
  // One wave: everything the page and its widgets read, in parallel.
  const [row, prefs, liveStats, erisRows, [github], mentorMatches, roadmapSubmissions, consents] = await Promise.all([
    profileViewRow(user.id), // shared with getLiveDashboardData: one read of the view per request
    getWidgetPrefs(user.id),
    getLiveDashboardData({ id: user.id, role: user.role }, user.degree ?? null),
    db.select({ role: erisScores.role, breakdown: erisScores.breakdownJson }).from(erisScores).where(eq(erisScores.userId, user.id)),
    db
      .select({ id: connections.id, tokenEnc: connections.tokenEnc, lastSyncAt: connections.lastSyncAt })
      .from(connections)
      .where(and(eq(connections.userId, user.id), eq(connections.sourceId, "github"))),
    // Faculty and alumni: matched students (compute_matches), shown only with the student's consent.
    isMentor ? matchesForMentor(user.id) : null,
    // Evidence submitted for roadmap milestones (pending until the engine confirms it).
    listMilestoneSubmissions(db, user.id).catch((err) => {
      console.error("[Dashboard] roadmap submissions query failed:", err);
      return [];
    }),
    getCurrentConsents(user.id),
  ]);
  // Accounts connected before the contribution calendar existed have none: queue their one catch-up sync.
  // Awaited (serverless may stop work after the response), cheap, and it never throws.
  if (github && !liveStats.githubActivity?.contributions) await ensureContributionCalendar(user.id, github.id);
  // Once, for grants given before the AI permission's full scope was disclosed; gone as soon as they answer.
  const notice = needsExternalAiScopeUpdate(consents.external_ai) ? <ConsentScopeNotice /> : undefined;
  const widgetData: WidgetData = {
    erisBreakdown: (role: string | null) => (role ? erisRows.find((e) => e.role === role)?.breakdown : undefined),
    github: { userId: user.id, connection: github ?? null, repositories: liveStats.repositories },
  };
  const firstName = user.name?.trim().split(/\s+/)[0] ?? "there";

  // compute_intelligence hasn't written a view yet (it's queued at the end of onboarding).
  if (!row || (row.view as ProfileViewDoc).version !== SUPPORTED_VIEW_VERSION) {
    return (
      <DashboardView
        notice={notice}
        name={firstName}
        profilePercent={liveStats.profilePercent}
        skillsCount={liveStats.skillsCount}
        githubReposCount={liveStats.githubReposCount}
        achievementsCount={liveStats.achievementsCount}
        opportunitiesCount={liveStats.opportunitiesCount}
        networkCount={liveStats.networkCount}
        journeyMilestones={liveStats.milestones}
        recentProjects={liveStats.recentProjects}
        githubActivity={liveStats.githubActivity}
        recentPublications={liveStats.recentPublications}
        recentAchievements={liveStats.recentAchievements}
        researchOpportunities={liveStats.researchOpportunities}
        internships={liveStats.internships}
        quickActions={liveStats.quickActions}
      >
        <div role="status" className="max-w-xl rounded-lg border border-dashed border-[#E7EAF3] bg-white p-6 shadow-2xs">
          <p className="font-semibold text-[#11182B]">Personalizing your dashboard…</p>
          <p className="mt-1 text-sm text-[#617493]">
            We&apos;re scoring your skills and projects against your goal. This usually takes under a minute.
          </p>
          <RefreshUntilReady />
        </div>
        <DashboardSkeleton grid />
      </DashboardView>
    );
  }

  const view = row.view as ProfileViewDoc;
  const now = new Date();
  const { visible, hidden } = compose(view, prefs);

  const line = [
    view.persona === "faculty" ? [user.academicTitle, user.department].filter(Boolean).join(", ") || "Faculty / mentor" : null,
    view.persona === "alumni" ? [user.jobTitle, user.company].filter(Boolean).join(" at ") || "Alumni" : null,
    view.goals.primaryRole ? `Built around ${roleLabel(view.goals.primaryRole)}` : null,
    view.persona !== "faculty" && view.persona !== "alumni" && view.goals.priorities[0] ? `${priorityLabel(view.goals.priorities[0])} first` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const updated = `Updated ${timeAgo(view.computedAt, now)}`;

  const completenessWidget = view.widgets.find((w) => w.id === "profile_completeness");
  const completenessPercent = (completenessWidget?.data as CompletenessData | undefined)?.percent ?? liveStats.profilePercent;
  const skillsCount = view.intelligence?.skills.length ?? liveStats.skillsCount ?? view.skills?.length ?? 0;
  const reposCount = liveStats.githubReposCount ?? view.projects?.length ?? 0;
  const achievementsCount = liveStats.achievementsCount ?? 0;
  const opportunitiesCount = liveStats.opportunitiesCount ?? 0;
  const networkCount = liveStats.networkCount ?? 0;

  return (
    <DashboardView
      notice={notice}
      name={firstName}
      line={line}
      updated={updated}
      profilePercent={completenessPercent}
      skillsCount={skillsCount}
      githubReposCount={reposCount}
      achievementsCount={achievementsCount}
      opportunitiesCount={opportunitiesCount}
      networkCount={networkCount}
      journeyMilestones={liveStats.milestones}
      recentProjects={liveStats.recentProjects}
      githubActivity={liveStats.githubActivity}
      recentPublications={liveStats.recentPublications}
      recentAchievements={liveStats.recentAchievements}
      researchOpportunities={liveStats.researchOpportunities}
      internships={liveStats.internships}
      quickActions={liveStats.quickActions}
      intelligence={view.intelligence}
      roadmapSubmissions={roadmapSubmissions}
      // Older views were written with invented next steps; only the engine's are shown.
      nextActions={view.intelligence ? view.nextActions : undefined}
    >
      {visible.length === 0 ? (
        <p className="text-[#617493]">You&apos;ve hidden every widget. Bring some back below.</p>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-flow-row-dense xl:grid-cols-3">
          {visible.map((w) => (
            <WidgetSlot key={w.def.id} widget={w} view={view} data={widgetData} now={now} matches={mentorMatches} submissions={roadmapSubmissions} layoutClass={intelligenceLayout(w.def.id, visible.map((v) => v.def.id))} />
          ))}
        </div>
      )}

      {hidden.length > 0 && <HiddenWidgets items={hidden.map((w) => ({ id: w.def.id, label: w.def.label }))} />}
    </DashboardView>
  );
}

type MentorMatches = { visible: MatchCard[]; hidden: number } | null;
const MATCH_WIDGETS = new Set(["student_matches", "top_talent"]);

/** The Home intelligence widgets share the dashboard's card style (coloured icon chip, compact title). */
const INTELLIGENCE_ACCENT: Partial<Record<string, { icon: React.ReactNode; tone: "purple" | "coral" | "blue" }>> = {
  eris_readiness: { icon: <Gauge />, tone: "purple" },
  skill_gaps: { icon: <Target />, tone: "coral" },
  github_activity: { icon: <FolderGit2 />, tone: "blue" },
};
/** Engine-driven widgets: their bodies explain every no-data case themselves, so the worker's "empty" isn't used. */
const ENGINE_WIDGETS = new Set(["eris_readiness", "skill_gaps"]);

/**
 * With all three intelligence widgets on screen, Where you stand and Recent GitHub work stack in the left two
 * columns and Skills to develop runs down the right, so no card leaves a hole beside it. Pins reorder freely:
 * dense flow fills each gap. Otherwise the registry's sizes apply.
 */
function intelligenceLayout(id: string, visibleIds: string[]): string | undefined {
  const trio = ["eris_readiness", "skill_gaps", "github_activity"].every((w) => visibleIds.includes(w));
  if (id === "eris_readiness") return "md:col-span-2";
  if (!trio) return undefined;
  if (id === "skill_gaps") return "xl:row-span-2";
  // Two columns (tablet): beside the longer Skills list it keeps its own height instead of stretching empty.
  if (id === "github_activity") return "md:self-start xl:col-span-2 xl:self-stretch";
  return undefined;
}

/** Rows the widgets render, loaded once by the page (no per-widget queries). */
type WidgetData = {
  erisBreakdown: (role: string | null) => Record<string, unknown> | undefined;
  github: GithubWidgetData;
};

function WidgetSlot({
  widget, view, data, now, matches, submissions, layoutClass,
}: { widget: ComposedWidget; view: ProfileViewDoc; data: WidgetData; now: Date; matches: MentorMatches; submissions: MilestoneSubmission[]; layoutClass?: string }) {
  const { def, scored } = widget;
  // A match widget stops being a preview once there are matches to show.
  const hasMatches = MATCH_WIDGETS.has(def.id) && Boolean(matches && (matches.visible.length || matches.hidden));
  const engineState = ENGINE_WIDGETS.has(def.id) && view.intelligence ? (scored && scored.state !== "empty" ? scored.state : "ready") : null;
  const state = hasMatches ? "ready" : (engineState ?? widget.state);
  const lastSync =
    def.id === "github_activity" ? (scored?.data as { lastSyncAt?: string | null } | null)?.lastSyncAt : null;
  const staleBySync = lastSync && now.getTime() - new Date(lastSync).getTime() > STALE_AFTER_HOURS * 3600_000;
  const effectiveState = state !== "empty" && staleBySync ? "stale" : state;

  return (
    <WidgetWrapper
      id={def.id}
      label={def.label}
      module={def.module}
      size={def.size}
      state={effectiveState}
      pinned={widget.pinned}
      primaryAction={def.primaryAction}
      staleNote={lastSync ? `Synced ${timeAgo(lastSync, now)}.` : undefined}
      refreshable={def.freshnessField === "github" ? "github" : undefined}
      accent={INTELLIGENCE_ACCENT[def.id]}
      layoutClass={layoutClass}
    >
      <WidgetErrorBoundary label={def.label}>
        <Suspense fallback={<WidgetSkeleton label={def.label} />}>
          {effectiveState === "empty" ? <WidgetEmpty def={def} /> : <WidgetBody widget={widget} view={view} data={data} now={now} matches={hasMatches ? matches : null} submissions={submissions} />}
        </Suspense>
      </WidgetErrorBoundary>
    </WidgetWrapper>
  );
}

/** Maps a registry id to its component. Unknown ids never get here (compose() only yields registry widgets). */
function WidgetBody({
  widget, view, data: rows, now, matches, submissions,
}: { widget: ComposedWidget; view: ProfileViewDoc; data: WidgetData; now: Date; matches: MentorMatches; submissions: MilestoneSubmission[] }) {
  const data = widget.scored?.data;
  // Older views scored these with the previous formula; don't show it beside the engine's results.
  if ((widget.def.id === "eris_readiness" || widget.def.id === "skill_gaps") && !view.intelligence) {
    return <p className="text-sm text-muted-foreground">Being updated. This is recalculated from your evidence the next time your profile is processed.</p>;
  }
  switch (widget.def.id) {
    case "eris_readiness":
      return <ErisWidget intelligence={view.intelligence} primaryRole={view.goals.primaryRole} submissions={submissions} />;
    case "skill_gaps":
      return <SkillGapsWidget intelligence={view.intelligence} primaryRole={view.goals.primaryRole} submissions={submissions} />;
    case "market_gap": {
      const gap = view.goals.primaryRole ? view.marketGap?.[view.goals.primaryRole] : undefined;
      return gap ? <MarketGapWidget gap={gap} /> : <WidgetEmpty def={widget.def} />;
    }
    case "github_activity":
      return <GithubWidget data={rows.github} now={now} />;
    case "profile_completeness":
      return <CompletenessWidget data={data as CompletenessData} />;
    case "job_matches":
      return <JobMatchesWidget data={data as { matches?: [] }} />;
    case "student_matches":
    case "top_talent":
      return matches ? <MatchesWidget visible={matches.visible} hidden={matches.hidden} /> : <PreviewWidget def={widget.def} />;
    case "mentee_requests":
    case "research_feed":
    case "referral_requests":
    case "alumni_network":
      return <PreviewWidget def={widget.def} />;
  }
}


function DashboardSkeleton({ grid }: { grid?: boolean }) {
  return (
    <div role="status" aria-label="Loading your dashboard" className={grid ? "mt-6" : ""}>
      {!grid && <div aria-hidden className="h-14 w-2/3 max-w-lg animate-pulse rounded-md bg-muted" />}
      <div aria-hidden className="mt-10 grid animate-pulse grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        <div className="h-56 rounded-lg border bg-muted xl:col-span-2" />
        <div className="h-56 rounded-lg border bg-muted" />
        <div className="h-56 rounded-lg border bg-muted" />
        <div className="h-56 rounded-lg border bg-muted" />
      </div>
    </div>
  );
}
