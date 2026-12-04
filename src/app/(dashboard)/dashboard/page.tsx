import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { Suspense } from "react";

import { HiddenWidgets, RefreshUntilReady } from "@/components/dashboard/dashboard-client";
import { ConsentScopeNotice } from "@/components/dashboard/consent-scope-notice";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { WidgetErrorBoundary } from "@/components/dashboard/widget-error-boundary";
import { WidgetEmpty, WidgetSkeleton } from "@/components/dashboard/widget-states";
import { WidgetWrapper } from "@/components/dashboard/widget-wrapper";
import { priorityLabel, roleLabel } from "@/components/dashboard/widgets/labels";
import { MatchesWidget } from "@/components/dashboard/widgets/matches-widget";
import { PreviewWidget } from "@/components/dashboard/widgets/preview-widget";
import { db } from "@/db";
import { connections } from "@/db/schema";
import { openCredential } from "@/lib/connectors/connections";
import { ensureContributionCalendar } from "@/lib/connectors/contribution-calendar";
import { requireOnboardedUser } from "@/lib/dal";
import { compose, type ComposedWidget } from "@/lib/dashboard/compose";
import { getWidgetPrefs } from "@/lib/dashboard/prefs";
import type { CompletenessData, ProfileViewDoc } from "@/lib/dashboard/types";
import { timeAgo } from "@/lib/format";
import { matchesForMentor, type MatchCard } from "@/lib/matches";
import { needsExternalAiScopeUpdate } from "@/lib/consent/catalog";
import { getCurrentConsents } from "@/lib/consent/store";

import { getLiveDashboardData } from "@/lib/dashboard/stats";
import { profileViewRow } from "@/lib/dashboard/view-row";
import { listMilestoneSubmissions } from "@/lib/roadmap/submissions";

export const metadata: Metadata = { title: "Dashboard" };

const SUPPORTED_VIEW_VERSION = 1;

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
  const [row, prefs, liveStats, [github], mentorMatches, roadmapSubmissions, consents] = await Promise.all([
    profileViewRow(user.id), // shared with getLiveDashboardData: one read of the view per request
    getWidgetPrefs(user.id),
    getLiveDashboardData({ id: user.id, role: user.role }, user.degree ?? null),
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
  // For the Recent work card: which GitHub account is connected and when it last synced.
  const githubAccount = github
    ? { login: openCredential<{ login?: string }>(user.id, "github", github.tokenEnc)?.login ?? null, lastSyncAt: github.lastSyncAt?.toISOString() ?? null }
    : null;
  const firstName = user.name?.trim().split(/\s+/)[0] ?? "there";

  // compute_intelligence hasn't written a view yet (it's queued at the end of onboarding).
  if (!row || (row.view as ProfileViewDoc).version !== SUPPORTED_VIEW_VERSION) {
    return (
      <DashboardView
        notice={
          <>
            {notice}
            <div role="status" className="rounded-lg border border-dashed border-[#E7EAF3] bg-white p-4 shadow-2xs">
              <p className="font-semibold text-[#11182B]">Personalizing your dashboard…</p>
              <p className="mt-1 text-sm text-[#617493]">
                We&apos;re scoring your skills and projects against your goal. This usually takes under a minute.
              </p>
              <RefreshUntilReady />
            </div>
          </>
        }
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
        githubAccount={githubAccount}
      />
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
      githubAccount={githubAccount}
    >
      {/* Faculty and alumni only: students have no widgets (their dashboard covers the same ground). */}
      {visible.length + hidden.length > 0 && (
        <>
          {visible.length === 0 ? (
            <p className="text-[#617493]">You&apos;ve hidden every widget. Bring some back below.</p>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-flow-row-dense xl:grid-cols-3">
              {visible.map((w) => (
                <WidgetSlot key={w.def.id} widget={w} matches={mentorMatches} />
              ))}
            </div>
          )}

          {hidden.length > 0 && <HiddenWidgets items={hidden.map((w) => ({ id: w.def.id, label: w.def.label }))} />}
        </>
      )}
    </DashboardView>
  );
}

type MentorMatches = { visible: MatchCard[]; hidden: number } | null;
const MATCH_WIDGETS = new Set(["student_matches", "top_talent"]);

function WidgetSlot({ widget, matches }: { widget: ComposedWidget; matches: MentorMatches }) {
  const { def } = widget;
  // A match widget stops being a preview once there are matches to show.
  const hasMatches = MATCH_WIDGETS.has(def.id) && Boolean(matches && (matches.visible.length || matches.hidden));
  const state = hasMatches ? "ready" : widget.state;

  return (
    <WidgetWrapper id={def.id} label={def.label} module={def.module} size={def.size} state={state} pinned={widget.pinned} primaryAction={def.primaryAction}>
      <WidgetErrorBoundary label={def.label}>
        <Suspense fallback={<WidgetSkeleton label={def.label} />}>
          {state === "empty" ? (
            <WidgetEmpty def={def} />
          ) : hasMatches && matches ? (
            <MatchesWidget visible={matches.visible} hidden={matches.hidden} />
          ) : (
            <PreviewWidget def={def} />
          )}
        </Suspense>
      </WidgetErrorBoundary>
    </WidgetWrapper>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading your dashboard">
      <div aria-hidden className="h-14 w-2/3 max-w-lg animate-pulse rounded-md bg-muted" />
      <div aria-hidden className="mt-10 grid animate-pulse grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        <div className="h-56 rounded-lg border bg-muted xl:col-span-2" />
        <div className="h-56 rounded-lg border bg-muted" />
        <div className="h-56 rounded-lg border bg-muted" />
        <div className="h-56 rounded-lg border bg-muted" />
      </div>
    </div>
  );
}
