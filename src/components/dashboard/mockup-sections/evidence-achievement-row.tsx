"use client";

import {
  ArrowRight,
  Award,
  BookOpen,
  ExternalLink,
  FileText,
  FileUp,
  FolderGit2,
  GitBranch,
  Medal,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { refreshGithub } from "@/app/(dashboard)/dashboard/actions";
import { describeDay, layoutCalendar } from "@/lib/dashboard/github-contributions";
import { timeAgo } from "@/lib/format";
import type {
  AchievementItem,
  GitHubActivityData,
  GitHubContributionsData,
  PublicationItem,
  RecentProjectItem,
} from "@/lib/dashboard/stats";

function GithubIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}

/** The connected GitHub account: its handle (when GitHub returned one) and when it last synced. */
export type GithubAccount = { login: string | null; lastSyncAt: string | null };

interface EvidenceAchievementRowProps {
  projects?: RecentProjectItem[];
  githubAccount?: GithubAccount | null;
  githubActivity?: GitHubActivityData | null;
  publications?: PublicationItem[];
  achievements?: AchievementItem[];
}

export function EvidenceAchievementRow({
  projects,
  githubAccount,
  githubActivity,
  publications,
  achievements,
}: EvidenceAchievementRowProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <RecentProjectsCard projects={projects} account={githubAccount} />
      <GitHubActivityCard activity={githubActivity} />
      <RecentPublicationsCard publications={publications} />
      <AchievementsCard achievements={achievements} />
    </div>
  );
}

/** Each recent repository gets its own soft tint, so the three read as separate pieces of work at a glance. */
const PROJECT_TINTS = [
  { card: "from-sky-50/90 hover:border-sky-200", bar: "bg-sky-400", chip: "bg-sky-100 text-sky-700" },
  { card: "from-violet-50/90 hover:border-violet-200", bar: "bg-violet-400", chip: "bg-violet-100 text-violet-700" },
  { card: "from-emerald-50/90 hover:border-emerald-200", bar: "bg-emerald-400", chip: "bg-emerald-100 text-emerald-700" },
];
const LANG_DOT = ["bg-sky-500", "bg-teal-500", "bg-indigo-400"];
const STALE_AFTER_MS = 7 * 24 * 3600_000;

/** Only a real http(s) link is rendered; otherwise the GitHub URL from the owner/name the sync stored. */
const repoHref = (p: RecentProjectItem) => (p.url && /^https?:\/\//.test(p.url) ? p.url : `https://github.com/${p.title}`);

/** "Now" on the client only (null while server rendering), so relative times never mismatch on hydration. */
let pageLoadedAt: number | null = null;
const noSubscribe = () => () => {};
function useNow(): Date | null {
  const ms = useSyncExternalStore(noSubscribe, () => (pageLoadedAt ??= Date.now()), () => null);
  return ms === null ? null : new Date(ms);
}

/**
 * Recent work: the GitHub account, its sync state and the most recently pushed repositories, in one card
 * (formerly Recent Projects plus the separate Recent GitHub work widget).
 */
function RecentProjectsCard({ projects = [], account }: { projects?: RecentProjectItem[]; account?: GithubAccount | null }) {
  const now = useNow();
  const recent = projects.slice(0, 3);
  const stale = Boolean(now && account?.lastSyncAt && now.getTime() - new Date(account.lastSyncAt).getTime() > STALE_AFTER_MS);

  return (
    <div data-testid="recent-work-card" className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#E7EAF3] bg-white p-3.5 shadow-2xs sm:p-5">
      {/* A faint colour wash behind the header; purely decorative. */}
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-12 size-40 rounded-full bg-gradient-to-br from-sky-200/50 via-violet-200/40 to-transparent blur-2xl motion-safe:animate-[recentGlow_9s_ease-in-out_infinite]" />

      <div className="relative flex items-center justify-between border-b border-[#F0F2F7] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#EDF5FF] text-[#2878F0]">
            <FolderGit2 className="size-4" />
          </div>
          <h2 className="font-sans text-sm font-bold text-[#11182B]">Recent Projects</h2>
        </div>
        <Link
          href="/projects"
          className="group inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#8554FF] hover:text-[#703DE5]"
        >
          <span>View All</span>
          <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>

      {/* Account and sync state. */}
      {account && (
        <div className="relative mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          {account.login ? (
            <a
              href={`https://github.com/${account.login}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-slate-900/[0.04] px-2 py-0.5 font-semibold text-slate-800 transition-colors hover:bg-sky-50 hover:text-sky-700 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <GithubIcon className="size-3" />@{account.login}
            </a>
          ) : (
            <span className="text-[#617493]">GitHub</span>
          )}
          <span className="inline-flex items-center gap-1.5 text-[#617493]" suppressHydrationWarning>
            <span aria-hidden className={`size-1.5 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400 motion-safe:animate-pulse"}`} />
            {account.lastSyncAt ? (now ? `Synced ${timeAgo(account.lastSyncAt, now)}` : "Synced") : "First import running"}
            {account.lastSyncAt && <RefreshGithubButton />}
          </span>
        </div>
      )}

      {recent.length > 0 ? (
        <ul className="relative my-2.5 space-y-2.5" aria-label="Recent repositories">
          {recent.map((p, i) => {
            const tint = PROJECT_TINTS[i % PROJECT_TINTS.length];
            const [owner, name] = p.title.includes("/") ? p.title.split("/", 2) : [null, p.title];
            return (
              <li
                key={p.id}
                style={{ animationDelay: `${i * 70}ms` }}
                className={`group/repo relative overflow-hidden rounded-xl border border-[#EEF1F6] bg-gradient-to-r ${tint.card} to-white py-2.5 pr-3 pl-4 transition-[transform,border-color,box-shadow] duration-150 hover:-translate-y-px hover:shadow-sm motion-safe:animate-[recentIn_320ms_ease-out_both]`}
              >
                <span aria-hidden className={`absolute inset-y-2 left-1.5 w-[3px] rounded-full ${tint.bar} transition-transform duration-150 group-hover/repo:scale-y-110`} />
                <div className="flex items-start justify-between gap-2">
                  <a
                    href={repoHref(p)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 items-center gap-1 rounded-sm text-xs font-bold text-[#11182B] hover:text-[#2878F0] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    title={p.title}
                  >
                    {owner && <span className="shrink-0 font-normal text-[#617493]">{owner}/</span>}
                    <span className="truncate">{name}</span>
                    <ExternalLink aria-hidden className="size-3 shrink-0 opacity-0 transition-opacity group-hover/repo:opacity-100" />
                    <span className="sr-only">(opens GitHub)</span>
                  </a>
                  {p.impact !== null && (
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${tint.chip}`}>Impact {p.impact}</span>
                  )}
                </div>
                {p.description && <p className="mt-0.5 line-clamp-1 text-[11px] text-[#617493]">{p.description}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#617493]">
                  {p.languages.map((lang, li) => (
                    <span key={lang} className="inline-flex items-center gap-1">
                      <span aria-hidden className={`size-1.5 rounded-full ${LANG_DOT[li]}`} />
                      {lang}
                    </span>
                  ))}
                  {p.topics.map((t) => (
                    <span key={t} className="rounded-md bg-white/80 px-1.5 py-px font-medium text-[#4A5568] ring-1 ring-[#E7EAF3] ring-inset">
                      {t}
                    </span>
                  ))}
                  <span className="ml-auto inline-flex items-center gap-2.5">
                    {p.stars > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <Star aria-hidden className="size-3 fill-amber-400 text-amber-400" />
                        {p.stars}
                        <span className="sr-only">stars</span>
                      </span>
                    )}
                    {p.forks > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <GitBranch aria-hidden className="size-3" />
                        {p.forks}
                        <span className="sr-only">forks</span>
                      </span>
                    )}
                    {p.updatedAt && now && <span suppressHydrationWarning>Updated {timeAgo(p.updatedAt, now)}</span>}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="relative my-auto flex flex-col items-center px-2 py-6 text-center">
          <div className="mb-2.5 flex size-10 items-center justify-center rounded-full bg-sky-50 text-sky-600">
            <GithubIcon className="size-5" />
          </div>
          <p className="text-xs font-bold text-[#11182B]">
            {!account ? "GitHub isn't connected" : account.lastSyncAt ? "No repositories yet" : "Your first import is running"}
          </p>
          <p className="mt-1 max-w-[220px] text-[11px] text-[#617493]">
            {!account
              ? "Connect it to show your repositories and use them as evidence for your skills."
              : account.lastSyncAt
                ? "Push a project to GitHub and it appears here after the next sync."
                : "Repositories appear here once it finishes."}
          </p>
          {!account && (
            <Link
              href="/connections"
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              <Plus className="size-3" />
              <span>Connect GitHub</span>
            </Link>
          )}
        </div>
      )}

      <p className="relative mt-auto border-t border-[#F0F2F7] pt-2 text-[10px] leading-4 text-[#617493]">
        {recent.length > 0
          ? "Newest push first, as GitHub reports it. Details show what a repository contains, not who wrote each part."
          : "Synced from GitHub"}
      </p>
    </div>
  );
}

/** Queues a GitHub sync (the rate-limited refresh action); shows its outcome inline. */
function RefreshGithubButton() {
  const [state, setState] = useState<"idle" | "queued" | "error">("idle");
  const [pending, start] = useTransition();
  if (state === "queued") return <span role="status" className="font-semibold text-emerald-700">· Sync started</span>;
  return (
    <button
      type="button"
      disabled={pending}
      data-testid="recent-work-refresh"
      title={state === "error" ? "Couldn't start a sync. Try again." : "Sync GitHub now"}
      onClick={() =>
        start(async () => {
          const result = await refreshGithub().catch(() => ({ ok: false as const }));
          setState(result.ok ? "queued" : "error");
        })
      }
      className="inline-flex items-center gap-1 rounded-md px-1 font-semibold text-[#2878F0] transition-colors hover:bg-sky-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
    >
      <RefreshCw aria-hidden className={`size-3 ${pending ? "animate-spin" : ""}`} />
      {state === "error" ? "Retry" : "Refresh"}
    </button>
  );
}

// GitHub's light-theme contribution colours, indexed by GitHub's own level (0 = none, 4 = most).
const LEVEL_COLORS = ["bg-[#EBEDF0]", "bg-[#9BE9A8]", "bg-[#40C463]", "bg-[#30A14E]", "bg-[#216E39]"];
const DAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

function ContributionCalendar({ data }: { data: GitHubContributionsData }) {
  const { weeks, months } = useMemo(() => layoutCalendar(data.days), [data.days]);
  const scroller = useRef<HTMLDivElement>(null);
  // How far the grid is scrolled. A month label whose start sits under the pinned weekday column would be cut in
  // half, so it is hidden until scrolled back into view (labels and cells shift by the same amount).
  const [scrolled, setScrolled] = useState(0);
  // Open on the most recent weeks, as GitHub does; earlier weeks scroll into view.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    setScrolled(el.scrollLeft);
  }, [weeks.length]);

  const t = data.totals;
  const breakdown = t
    ? [
        plural(t.commits, "commit", "commits"),
        plural(t.pullRequests, "pull request", "pull requests"),
        plural(t.issues, "issue", "issues"),
        plural(t.reviews, "review", "reviews"),
      ].join(" · ")
    : null;

  return (
    <div className="py-3" data-testid="contribution-calendar">
      <p className="text-xs text-[#4A5568]">
        <span className="font-bold tabular-nums text-[#11182B]">{(data.total ?? 0).toLocaleString("en")}</span>{" "}
        {data.total === 1 ? "contribution" : "contributions"} in the last year
      </p>

      <div
        ref={scroller}
        onScroll={(e) => setScrolled(e.currentTarget.scrollLeft)}
        className="mt-2 overflow-x-auto pb-1 [scrollbar-width:thin]"
        tabIndex={0}
        aria-label="Contribution calendar, scroll for earlier weeks"
      >
        <div className="inline-flex gap-[3px]" role="img" aria-label={`${data.total ?? 0} contributions in the last year`}>
          <div className="sticky left-0 z-10 flex flex-col gap-[2px] bg-white pr-1 pt-[14px]">
            {DAY_LABELS.map((d, i) => (
              <span key={i} className="h-[9px] text-[9px] leading-[9px] text-[#64748B]">
                {d}
              </span>
            ))}
          </div>
          <div>
            <div className="relative h-[12px]">
              {months.map((m) => (
                <span
                  key={`${m.column}-${m.label}`}
                  className="absolute top-0 text-[9px] leading-none text-[#64748B]"
                  data-month-label={m.label}
                  style={{ left: m.column * 11, visibility: m.column * 11 < scrolled - 0.5 ? "hidden" : undefined }}
                >
                  {m.label}
                </span>
              ))}
            </div>
            <div className="mt-[2px] flex gap-[2px]">
              {weeks.map((week, w) => (
                <div key={w} className="flex flex-col gap-[2px]">
                  {week.map((cell, d) =>
                    cell ? (
                      <div
                        key={d}
                        className={`size-[9px] rounded-[2px] ${LEVEL_COLORS[cell.level] ?? LEVEL_COLORS[0]}`}
                        title={describeDay(cell)}
                        data-level={cell.level}
                      />
                    ) : (
                      <div key={d} className="size-[9px]" aria-hidden="true" />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
        <span className="truncate">{data.syncedAt ? `Synced ${shortDate(data.syncedAt)}` : ""}</span>
        <span className="flex shrink-0 items-center gap-[3px]" aria-label="Legend: fewer to more contributions">
          Less
          {LEVEL_COLORS.map((c) => (
            <span key={c} className={`size-[9px] rounded-[2px] ${c}`} aria-hidden="true" />
          ))}
          More
        </span>
      </div>

      {breakdown && <p className="mt-2 text-[11px] leading-4 text-[#4A5568]">{breakdown}</p>}
      {data.hasRestricted && t && t.restricted > 0 && (
        <p className="mt-0.5 text-[11px] leading-4 text-[#64748B]">
          Includes {plural(t.restricted, "private contribution", "private contributions")}; GitHub does not share
          their repositories.
        </p>
      )}
      {data.lastError && (
        <p className="mt-1.5 text-[11px] leading-4 text-amber-700" role="status">
          The last refresh failed ({data.lastError}). Showing data from the last successful sync.
        </p>
      )}
    </div>
  );
}

function ContributionNotice({ data }: { data: GitHubContributionsData | null }) {
  return (
    <div className="py-4 text-center" data-testid="contribution-unavailable">
      <p className="text-xs font-semibold text-[#11182B]">
        {data ? "Contribution calendar unavailable" : "No contribution calendar yet"}
      </p>
      <p className="mx-auto mt-1 max-w-[230px] text-[11px] leading-4 text-[#617493]">
        {data?.lastError
          ? `The last attempt failed: ${data.lastError}.`
          : "Your calendar is fetched from GitHub during a sync, and none has finished since it was added. Your repository stats below are unaffected."}
      </p>
      <SyncGithubButton />
      {data?.lastError && (
        <Link href="/connections" className="mt-1.5 block text-[11px] font-semibold text-primary hover:underline">
          Reconnect GitHub
        </Link>
      )}
    </div>
  );
}

/** Queues a GitHub sync (the existing rate-limited refresh action); the calendar arrives when it finishes. */
function SyncGithubButton() {
  const [state, setState] = useState<"idle" | "queued" | "error">("idle");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  if (state === "queued") {
    return (
      <p role="status" className="mx-auto mt-2 max-w-[230px] text-[11px] leading-4 text-emerald-700" data-testid="contribution-sync-queued">
        Sync started. Your calendar appears here when it finishes, usually within a few minutes. Refresh the page to check.
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        disabled={pending}
        data-testid="contribution-sync"
        onClick={() =>
          start(async () => {
            const result = await refreshGithub().catch(() => ({ ok: false as const, error: "Couldn't start a sync. Try again." }));
            if (result.ok) setState("queued");
            else {
              setState("error");
              setMessage(result.error);
            }
          })
        }
        className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#F4F1FD] px-3 py-1.5 text-[11px] font-semibold text-[#6B3FE0] transition-colors hover:bg-[#ECE6FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {pending ? "Starting…" : "Sync GitHub now"}
      </button>
      {state === "error" && (
        <p role="alert" className="mt-1.5 text-[11px] text-amber-700">
          {message}
        </p>
      )}
    </>
  );
}

function GitHubActivityCard({ activity }: { activity?: GitHubActivityData | null }) {
  const hasActivity = Boolean(activity && (activity.hasRepos || activity.contributions));
  const contributions = activity?.contributions ?? null;

  return (
    <div data-testid="github-activity-card" className="flex min-w-0 flex-col justify-between rounded-2xl border border-[#E7EAF3] bg-white p-3.5 sm:p-5 shadow-2xs">
      <div className="flex items-center justify-between border-b border-[#F0F2F7] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#F3EFFF] text-[#8554FF]">
            <GithubIcon className="size-4" />
          </div>
          <h2 className="font-sans text-sm font-bold text-[#11182B]">GitHub Activity</h2>
        </div>
        <Link
          href="/settings/integrations"
          className="group inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#8554FF] hover:text-[#703DE5]"
        >
          <span>Manage</span>
          <ExternalLink className="size-3 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>

      {hasActivity ? (
        <>
          <div className="my-auto min-w-0">
            {contributions?.available ? (
              <ContributionCalendar data={contributions} />
            ) : (
              <ContributionNotice data={contributions} />
            )}
          </div>

          {/* Summary stats (all from synced repository data) */}
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-2 border-t border-[#F0F2F7] pt-3 text-center">
            <div>
              <p className="font-sans text-xs font-bold tabular-nums text-[#11182B]">{activity?.stars ?? 0}</p>
              <p className="text-[10px] text-[#64748B]">Stars</p>
            </div>
            <div>
              <p className="font-sans text-xs font-bold tabular-nums text-[#11182B]">{activity?.repositories || 0}</p>
              <p className="text-[10px] text-[#64748B]">Repositories</p>
            </div>
            <div>
              <p className="font-sans text-xs font-bold tabular-nums text-[#11182B]">{activity?.languages || 0}</p>
              <p className="text-[10px] text-[#64748B]">Languages</p>
            </div>
            <div>
              <p className="font-sans text-xs font-bold tabular-nums text-[#11182B]">{activity?.forks ?? 0}</p>
              <p className="text-[10px] text-[#64748B]">Forks</p>
            </div>
          </div>
        </>
      ) : (
        <div className="my-auto py-6 px-2 text-center flex flex-col items-center">
          <div className="size-10 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mb-2.5">
            <GithubIcon className="size-5" />
          </div>
          <p className="text-xs font-bold text-[#11182B]">No GitHub Activity Recorded</p>
          <p className="text-[11px] text-[#617493] mt-1 max-w-[200px]">
            Connect GitHub to see your contribution calendar and repository stats.
          </p>
          <Link
            href="/settings/integrations"
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8554FF] text-white text-xs font-semibold hover:bg-[#703DE5] transition-colors"
          >
            <span>Connect GitHub</span>
          </Link>
        </div>
      )}
    </div>
  );
}

function RecentPublicationsCard({ publications = [] }: { publications?: PublicationItem[] }) {
  const hasPubs = publications.length > 0;

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#E7EAF3] bg-white p-3.5 sm:p-5 shadow-2xs">
      <div className="flex items-center justify-between border-b border-[#F0F2F7] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#F4F1FD] text-[#8554FF]">
            <FileText className="size-4" />
          </div>
          <h2 className="font-sans text-sm font-bold text-[#11182B]">Recent Publications</h2>
        </div>
        <Link
          href="/achievements"
          className="group inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#8554FF] hover:text-[#703DE5]"
        >
          <span>View All</span>
          <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>

      {hasPubs ? (
        <div className="my-auto divide-y divide-[#F4F6F9] py-1">
          {publications.slice(0, 4).map((pub, i) => (
            <div key={i} className="group py-2.5 transition-colors hover:text-[#8554FF]">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F3EFFF] text-[#8554FF]">
                  <FileText className="h-3 w-3" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-xs font-semibold text-[#11182B] group-hover:text-[#8554FF] transition-colors leading-snug">
                    {pub.title}
                  </p>
                  {(pub.year || pub.source) && (
                    <p className="mt-1 text-[10px] text-[#617493]">
                      {[pub.year, pub.source].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="my-auto py-6 px-2 text-center flex flex-col items-center">
          <div className="size-10 rounded-full bg-indigo-50 text-[#8554FF] flex items-center justify-center mb-2.5">
            <BookOpen className="size-5" />
          </div>
          <p className="text-xs font-bold text-[#11182B]">No Publications Found</p>
          <p className="text-[11px] text-[#617493] mt-1 max-w-[200px]">
            Upload your resume or CV to extract and verify your scholarly papers and preprints.
          </p>
          <Link
            href="/onboarding/resume"
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8554FF] text-white text-xs font-semibold hover:bg-[#703DE5] transition-colors"
          >
            <FileUp className="size-3" />
            <span>Upload Resume</span>
          </Link>
        </div>
      )}

      <div className="border-t border-[#F8FAFC] pt-2 text-[11px] text-[#617493] flex justify-between items-center">
        <span>{hasPubs ? `${publications.length} ${publications.length === 1 ? "paper" : "papers"}` : "Research"}</span>
        <span className="font-medium text-[#19C58A]">
          {hasPubs ? "From your profile" : "None yet"}
        </span>
      </div>
    </div>
  );
}

function AchievementsCard({ achievements = [] }: { achievements?: AchievementItem[] }) {
  const hasAchievements = achievements.length > 0;

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#E7EAF3] bg-white p-3.5 sm:p-5 shadow-2xs">
      <div className="flex items-center justify-between border-b border-[#F0F2F7] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#FFF6E9] text-[#FFB547]">
            <Trophy className="size-4" />
          </div>
          <h2 className="font-sans text-sm font-bold text-[#11182B]">Achievements & Certs</h2>
        </div>
        <Link
          href="/achievements"
          className="group inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#8554FF] hover:text-[#703DE5]"
        >
          <span>View All</span>
          <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>

      {hasAchievements ? (
        <div className="my-auto divide-y divide-[#F4F6F9] py-1">
          {achievements.slice(0, 4).map((item, i) => {
            const Icon =
              item.category === "patent"
                ? Trophy
                : item.category === "award"
                ? Medal
                : item.category === "certification"
                ? ShieldCheck
                : Award;
            const iconColor =
              item.category === "patent"
                ? "text-amber-500 bg-amber-50"
                : item.category === "award"
                ? "text-blue-500 bg-blue-50"
                : item.category === "certification"
                ? "text-emerald-500 bg-emerald-50"
                : "text-purple-500 bg-purple-50";

            return (
              <div key={i} className="flex items-center gap-3 py-2.5">
                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconColor}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-[#11182B]">{item.title}</p>
                  {item.subtitle && <p className="text-[10px] text-[#617493] truncate">{item.subtitle}</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="my-auto py-6 px-2 text-center flex flex-col items-center">
          <div className="size-10 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mb-2.5">
            <Trophy className="size-5" />
          </div>
          <p className="text-xs font-bold text-[#11182B]">No Achievements Yet</p>
          <p className="text-[11px] text-[#617493] mt-1 max-w-[200px]">
            Upload your resume or add honors, patents, and certifications to showcase credentials.
          </p>
          <Link
            href="/achievements"
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 transition-colors"
          >
            <Sparkles className="size-3" />
            <span>Add Credentials</span>
          </Link>
        </div>
      )}

      <div className="border-t border-[#F8FAFC] pt-2 text-[11px] text-[#617493] flex justify-between items-center">
        <span>Honors & certifications</span>
        <span className="font-semibold text-[#FFB547]">
          {hasAchievements ? `${achievements.length} Honors Total` : "0 Honors"}
        </span>
      </div>
    </div>
  );
}
