"use client";

import { ArrowRight, BookOpen, ExternalLink, GraduationCap, Sliders, Target } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { SkillIcon, SkillIconTile } from "@/components/dashboard/skill-icon";
import { roleLabel } from "@/components/dashboard/widgets/labels";
import { EVIDENCE_BASIS, LEVEL_STEPS, basisLine, evidenceBasisOf, levelStep, openRows, primaryAnalysis } from "@/lib/dashboard/intelligence";
import { expectsText, stateText } from "@/lib/dashboard/plain-language";
import type { EngineSkill, IntelligenceDoc, RoleAnalysis, RoleSkillRow } from "@/lib/dashboard/types";
/**
 * Priority as a soft tint on the whole gap tile instead of a HIGH / MEDIUM badge: light red for high, light yellow for
 * medium, light blue for low. The gradient is twice the tile's size and drifts slowly (background-position only).
 */
const PRIORITY_TINT = {
  High: "border-rose-200/80 from-rose-100/90 via-rose-50/40 to-rose-100/90 dark:border-rose-400/25 dark:from-rose-500/15 dark:via-rose-500/5 dark:to-rose-500/15",
  Medium: "border-amber-200/80 from-amber-100/90 via-yellow-50/40 to-amber-100/90 dark:border-amber-400/25 dark:from-amber-500/15 dark:via-amber-500/5 dark:to-amber-500/15",
  Low: "border-sky-200/80 from-sky-100/90 via-sky-50/40 to-sky-100/90 dark:border-sky-400/25 dark:from-sky-500/15 dark:via-sky-500/5 dark:to-sky-500/15",
} as const;

/**
 * Colour families for skills and recommendations. A skill keeps its colour everywhere (picked from its
 * name, not its position or a random value), so the palette carries identity and nothing else.
 */
// `fill`: one colour family from light to deep. The gradient spans the whole track, so a low level shows only the light
// shades and a full bar ends on the deepest one.
const PALETTE = [
  { fill: "from-violet-200 via-violet-400 to-violet-700", chip: "bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300", tint: "bg-violet-50/70 dark:bg-violet-500/10" },
  { fill: "from-blue-200 via-blue-400 to-blue-700", chip: "bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300", tint: "bg-blue-50/70 dark:bg-blue-500/10" },
  { fill: "from-indigo-200 via-indigo-400 to-indigo-700", chip: "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300", tint: "bg-indigo-50/70 dark:bg-indigo-500/10" },
  { fill: "from-purple-200 via-purple-400 to-purple-700", chip: "bg-purple-50 text-purple-600 dark:bg-purple-500/15 dark:text-purple-300", tint: "bg-purple-50/70 dark:bg-purple-500/10" },
  { fill: "from-orange-200 via-orange-400 to-orange-700", chip: "bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-300", tint: "bg-orange-50/70 dark:bg-orange-500/10" },
  { fill: "from-teal-200 via-teal-400 to-teal-700", chip: "bg-teal-50 text-teal-600 dark:bg-teal-500/15 dark:text-teal-300", tint: "bg-emerald-50/70 dark:bg-emerald-500/10" },
  { fill: "from-pink-200 via-pink-400 to-pink-700", chip: "bg-pink-50 text-pink-600 dark:bg-pink-500/15 dark:text-pink-300", tint: "bg-pink-50/70 dark:bg-pink-500/10" },
] as const;

export function paletteIndex(name: string): number {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % PALETTE.length;
}
const paletteFor = (name: string) => PALETTE[paletteIndex(name)];

function Card({ icon, iconClass, title, href, linkLabel, children, footer, className = "" }: { icon: ReactNode; iconClass: string; title: string; href: string; linkLabel: string; children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <section className={`flex h-full xl:min-h-72 flex-col rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-2xs sm:p-5 ${className}`}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${iconClass}`}>{icon}</div>
          <h2 className="font-sans text-base font-bold leading-tight text-foreground">{title}</h2>
        </div>
        <Link href={href} className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap gap-1 rounded-full px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10">
          <span>{linkLabel}</span>
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      <div className="flex min-h-0 flex-1 flex-col pt-3">{children}</div>
      {footer && <div className="mt-3 shrink-0 border-t border-border pt-2.5 text-xs text-muted-foreground">{footer}</div>}
    </section>
  );
}

function Empty({ title, body, href, action }: { title: string; body: string; href?: string; action?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
      <p className="text-xs font-semibold text-foreground">{title}</p>
      <p className="mt-1 max-w-[230px] text-[11px] text-muted-foreground">{body}</p>
      {href && action && (
        <Link href={href} className="mt-3 text-xs font-semibold text-primary hover:underline">
          {action}
        </Link>
      )}
    </div>
  );
}

const UPDATING = { title: "Being updated", body: "This is recalculated from your evidence the next time your profile is processed." };

/**
 * Skill Proficiency (what the student has) and Skill Gaps (what the goal still needs): two equal cards side by side
 * from lg, stacked below it. From lg, Skill Proficiency sets the row's height and Skill Gaps fills exactly that height
 * (absolutely positioned in its cell), scrolling its own list, so the two always match whatever each user has.
 * Learning Paths is its own row (<LearningPaths />).
 */
export function GrowthDevelopmentRow({ intelligence }: { intelligence?: IntelligenceDoc }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
      <div>
        <SkillProficiencyCard intelligence={intelligence} />
      </div>
      <div className="lg:relative">
        <SkillGaps intelligence={intelligence} fitParent />
      </div>
    </div>
  );
}

export function LearningPaths({ intelligence }: { intelligence?: IntelligenceDoc }) {
  return <LearningPathsCard intelligence={intelligence} />;
}

/** Skill Gaps for the user's chosen goal(s), with its own goal picker. */
export function SkillGaps({ intelligence, fitParent = false }: { intelligence?: IntelligenceDoc; fitParent?: boolean }) {
  const [roleIndex, setRoleIndex] = useState(0);
  return <SkillGapsCard intelligence={intelligence} role={intelligence?.roles[roleIndex]} roleIndex={roleIndex} onRole={setRoleIndex} fitParent={fitParent} />;
}

// ─── Skill Proficiency ──────────────────────────────────────────────────────

/**
 * Filled steps of the four-level bar: the engine's level, never a percentage. The score behind it is a points total with
 * evidence gates, so showing "70%" would suggest a precision the evidence doesn't have. Exported for tests.
 */
export function filledSteps(skill: Pick<EngineSkill, "proficiency" | "level">): number {
  return skill.proficiency === null || skill.proficiency === undefined ? 0 : levelStep(skill.level);
}

/**
 * One skill: name, one continuous bar and what the level is based on. The bar fills to the engine's level out of the
 * four steps (a level, never a percentage on screen). Its gradient is sized to the whole track, so the colour deepens
 * along the bar: a low level shows only the light shades of the skill's colour family, a full bar ends on the deepest.
 * It grows in once, then a soft light band sweeps across it on a loop; reduced motion shows the still end state.
 */
export function SkillRow({ skill, index, expectedLevel }: { skill: EngineSkill; index: number; expectedLevel?: string }) {
  const filled = filledSteps(skill);
  const pct = (filled / LEVEL_STEPS.length) * 100;
  const p = paletteFor(skill.name);
  const basis = evidenceBasisOf(skill);
  const line = filled ? basisLine(skill) : EVIDENCE_BASIS[basis].label;
  const label = `${skill.name}: ${filled ? skill.level : "not assessed"}${expectedLevel ? `, expected ${expectedLevel}` : ""}. ${EVIDENCE_BASIS[basis].explain}`;
  const delay = index * 80;
  return (
    <li className="flex items-start gap-3" data-skill={skill.name}>
      <span className="mt-0.5">
        <SkillIconTile name={skill.name} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-5 text-foreground" title={skill.name}>
          {skill.name}
        </p>
        <div className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-muted/70" role="img" aria-label={label} title={filled ? skill.level : "Not assessed yet"}>
          {filled > 0 && (
            <div
              data-testid="skill-bar-fill"
              data-steps={filled}
              className={`absolute inset-y-0 left-0 origin-left overflow-hidden rounded-full ${basis === "demonstrated" || basis === "assessed" ? "" : "opacity-70"} motion-safe:animate-[skillBarGrow_700ms_cubic-bezier(0.22,1,0.36,1)_both] motion-reduce:animate-none`}
              style={{ width: `${pct}%`, animationDelay: `${delay}ms` }}
            >
              <div className={`h-full bg-gradient-to-r ${p.fill}`} style={{ width: `${10000 / pct}%` }} />
              <span
                aria-hidden
                className="absolute inset-0 bg-gradient-to-r from-transparent via-white/45 to-transparent motion-safe:animate-[skillBarShimmer_2.6s_ease-in-out_infinite] motion-reduce:hidden dark:via-white/25"
                style={{ animationDelay: `${delay + 700}ms`, transform: "translateX(-100%)" }}
              />
            </div>
          )}
        </div>
        {line && <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground" title={(skill.levelBasis ?? []).join(" · ") || EVIDENCE_BASIS[basis].explain}>{line}</p>}
      </div>
    </li>
  );
}

/** A role row as a skill for the goal view, using the engine's skill entry when there is one so both views agree. */
function skillForRow(row: RoleSkillRow, skills: EngineSkill[]): EngineSkill {
  return (
    skills.find((s) => s.name === row.skill) ??
    ({ name: row.skill, category: "other", status: "inferred", proficiency: null, level: "Not assessed", confidence: 0, evidenceCount: 0, evidence: [], lastEvidenceAt: null, evidenceBasis: row.evidenceBasis ?? "not_found" } as EngineSkill)
  );
}

function SkillProficiencyCard({ intelligence }: { intelligence?: IntelligenceDoc }) {
  const skills = intelligence?.skills ?? [];
  const analysis = primaryAnalysis(intelligence);
  const [view, setView] = useState<"goal" | "all">("goal");
  const showGoal = view === "goal" && Boolean(analysis);
  const goalRows = analysis ? [...analysis.skills].sort((a, b) => Number(a.tier === "supporting") - Number(b.tier === "supporting") || levelStep(b.level) - levelStep(a.level)) : [];
  const basisCounts = skills.reduce<Record<string, number>>((acc, s) => ((acc[evidenceBasisOf(s)] = (acc[evidenceBasisOf(s)] ?? 0) + 1), acc), {});
  // The goal view has no footer: the bars speak for themselves. "All skills" keeps its short evidence summary.
  const footer = !intelligence || skills.length === 0 || showGoal
    ? undefined
    : [
          basisCounts.demonstrated || basisCounts.assessed ? `${(basisCounts.demonstrated ?? 0) + (basisCounts.assessed ?? 0)} shown in code or assessed` : null,
          basisCounts.repository_mention || basisCounts.described ? `${(basisCounts.repository_mention ?? 0) + (basisCounts.described ?? 0)} named or described only` : null,
          basisCounts.claimed ? `${basisCounts.claimed} listed only (not assessed)` : null,
        ].filter(Boolean).join(" · ");
  return (
    <Card
      icon={<Sliders aria-hidden className="size-4" />}
      iconClass="bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300"
      title="Skill Proficiency"
      href="/skills"
      linkLabel="View all"
      footer={footer}
    >
      {!intelligence ? (
        <Empty {...UPDATING} />
      ) : skills.length === 0 && !analysis ? (
        <Empty title="No skills to assess yet" body="Levels come from your repositories and projects." href="/connections" action="Connect GitHub" />
      ) : (
        <>
          {analysis && (
            <div role="tablist" aria-label="Which skills to show" className="mb-3.5 inline-flex shrink-0 self-start rounded-lg bg-muted/60 p-0.5 text-[13px] font-semibold">
              {(["goal", "all"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-md px-3 py-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${view === v ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {v === "goal" ? `For ${roleLabel(analysis.role)}` : "All skills"}
                </button>
              ))}
            </div>
          )}
          <ul className="space-y-4">
            {showGoal
              ? goalRows.slice(0, 7).map((r, i) => <SkillRow key={r.skill} skill={skillForRow(r, skills)} index={i} expectedLevel={r.expectedLevel} />)
              : skills.slice(0, 7).map((s, i) => <SkillRow key={s.name} skill={s} index={i} />)}
          </ul>
        </>
      )}
    </Card>
  );
}

// ─── Skill Gaps ─────────────────────────────────────────────────────────────

function RolePicker({ roles, index, onChange }: { roles: RoleAnalysis[]; index: number; onChange: (i: number) => void }) {
  if (roles.length < 2) return null; // one goal: Skill Proficiency's "For <goal>" tab already names it
  return (
    <label className="mb-3 block shrink-0 text-xs text-muted-foreground">
      <span className="sr-only">Career goal</span>
      <select
        value={index}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {roles.map((r, i) => (
          <option key={r.role} value={i}>
            {roleLabel(r.role)}
          </option>
        ))}
      </select>
    </label>
  );
}

const STATE_DOT: Record<string, string> = {
  green: "bg-emerald-500",
  blue: "bg-blue-500",
  orange: "bg-amber-500",
  grey: "bg-slate-400",
};

const joinNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * What a gap tile says, in everyday words: a short headline for where the student is with the skill, and one or two
 * sentences on what to do next. Same facts as the engine's state (never "you don't know it", only what the work shows),
 * without labels like "Practical proof needed" or "Goal: Working". Exported for tests.
 */
export function gapCopy(row: Pick<RoleSkillRow, "skill" | "state" | "category" | "prerequisiteFor">): { headline: string; next: string } {
  const s = row.skill;
  if (row.category === "foundation") {
    const after = (row.prerequisiteFor ?? []).filter(Boolean);
    return {
      headline: "A good place to start",
      next: after.length
        ? `${joinNames(after)} build${after.length === 1 ? "s" : ""} on ${s}, so learning it first makes the rest easier. Get the basics down, then use it in a small project.`
        : `Other skills you need build on ${s}, so learning it first makes the rest easier. Get the basics down, then use it in a small project.`,
    };
  }
  switch (gapBucket(row)) {
    case "proof":
      return { headline: "Mentioned, but not in your code yet", next: `Your projects talk about ${s}, but none of the code uses it yet. Add it to something you've already built, or make a small new project with it.` };
    case "practice":
      return { headline: "You've started, now go deeper", next: `You already use ${s}. Use it in a few more projects, and add tests, to get properly comfortable with it.` };
    case "possibly":
      return { headline: "You might already know this", next: `Your other skills suggest you know ${s}, but it doesn't show in your work yet. Build something that uses it directly.` };
    default:
      return { headline: "Not in your work yet", next: `We couldn't find ${s} in anything you've shared. Learn the basics, then build something small with it so it shows.` };
  }
}

/** One tile: the skill, where you are with it and what to do next, tinted by priority (no badge). */
function GapRow({ row, index }: { row: RoleSkillRow; index: number }) {
  const state = stateText(row);
  const { headline, next } = gapCopy(row);
  return (
    <li
      className={`flex items-start gap-3 rounded-xl border bg-gradient-to-br bg-[length:200%_200%] p-3.5 transition-shadow duration-150 hover:shadow-sm motion-safe:animate-[gapTint_7s_ease-in-out_infinite_alternate] ${PRIORITY_TINT[row.priority]}`}
      style={{ animationDelay: `${-index * 1.3}s` }}
      data-gap={row.skill}
      data-state={state.label}
      data-priority={row.priority}
    >
      <SkillIconTile name={row.skill} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-5 text-foreground" title={row.skill}>
          {row.skill}
          <span className="sr-only">, {row.priority.toLowerCase()} priority</span>
        </p>
        <p className="mt-1 flex min-w-0 items-center gap-2 text-[13px] font-medium leading-5 text-foreground/85" title={expectsText("This role", row.expectedLevel)}>
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${STATE_DOT[state.tone]}`} />
          {headline}
        </p>
        <p className="mt-1 text-[13px] leading-5 text-foreground/70">{next}</p>
      </div>
    </li>
  );
}

/** Summary buckets. Every skill for the goal lands in exactly one, so the parts always add up to the total. */
const BUCKETS = [
  { key: "meets", label: (n: number) => `${n} at goal` },
  { key: "practice", label: (n: number) => `${n} need${n === 1 ? "s" : ""} practice` },
  { key: "proof", label: (n: number) => `${n} need${n === 1 ? "s" : ""} project proof` },
  { key: "possibly", label: (n: number) => `${n} possibly relevant` },
  { key: "unshown", label: (n: number) => `${n} not yet shown` },
] as const;
type Bucket = (typeof BUCKETS)[number]["key"];

export function gapBucket(row: Pick<RoleSkillRow, "state" | "category">): Bucket {
  switch (row.category ?? row.state) {
    case "meets": case "met": return "meets";
    case "needs_practice": case "underdeveloped": return "practice";
    case "proof_needed": case "unverified": return "proof";
    case "possibly": case "inferred": return "possibly";
    default: return "unshown"; // foundation, not_shown, missing, not_assessed
  }
}

export function gapSummary(role: Pick<RoleAnalysis, "skills">): { total: number; parts: { key: Bucket; count: number; text: string }[] } {
  const counts = Object.fromEntries(BUCKETS.map((b) => [b.key, 0])) as Record<Bucket, number>;
  for (const row of role.skills) counts[gapBucket(row)] += 1;
  return { total: role.skills.length, parts: BUCKETS.filter((b) => counts[b.key] > 0).map((b) => ({ key: b.key, count: counts[b.key], text: b.label(counts[b.key]) })) };
}

const BUCKET_DOT: Record<Bucket, string> = { meets: "bg-emerald-500", practice: "bg-blue-500", proof: "bg-amber-500", possibly: "bg-slate-400", unshown: "bg-rose-400" };

function GapFooter({ role }: { role: RoleAnalysis }) {
  const { total, parts } = gapSummary(role);
  return (
    <div>
      <div className="mb-2 flex h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${total} skills for this goal: ${parts.map((p) => p.text).join(", ")}`}>
        {parts.map((p) => (
          <span key={p.key} className={BUCKET_DOT[p.key]} style={{ width: `${(p.count / total) * 100}%` }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {parts.map((p) => (
          <li key={p.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`size-1.5 rounded-full ${BUCKET_DOT[p.key]}`} />
            {p.text}
          </li>
        ))}
        <li className="ml-auto font-medium text-foreground/80">{total} skills</li>
      </ul>
    </div>
  );
}

/** "ML Engineer market demand · 3,288 JDs · 1,925 companies": the selected role's own profile, exact counts. */
export function marketLineText(role: Pick<RoleAnalysis, "role" | "framework">, named = true): string | null {
  const m = role.framework?.marketBasis;
  const name = roleLabel(role.role);
  if (!m?.used) return named ? `For ${name}` : null;
  return `${named ? `${name} market demand` : "Market demand"} · ${m.jds.toLocaleString("en-IN")} JDs · ${m.companies.toLocaleString("en-IN")} ${m.companies === 1 ? "company" : "companies"}`;
}

function SkillGapsCard({ intelligence, role, roleIndex, onRole, fitParent }: { intelligence?: IntelligenceDoc; role?: RoleAnalysis; roleIndex: number; onRole: (i: number) => void; fitParent: boolean }) {
  const open = role ? openRows(role) : [];
  return (
    <Card
      icon={<Target aria-hidden className="size-4" />}
      iconClass="bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
      title="Skill Gaps"
      href="/skills#gap-inventory"
      linkLabel="View all"
      footer={role?.assessed ? <GapFooter role={role} /> : undefined}
      className={fitParent ? "lg:absolute lg:inset-0 xl:min-h-0" : ""}
    >
      {!intelligence ? (
        <Empty {...UPDATING} />
      ) : !role ? (
        <Empty title="No role framework to compare with" body={intelligence.unsupportedRoles.length ? "Your selected goal doesn't have a competency framework yet." : "Choose a career goal to see what it needs. Goals are chosen during onboarding."} />
      ) : !role.assessed ? (
        <>
          <RolePicker roles={intelligence.roles} index={roleIndex} onChange={onRole} />
          <Empty title="We need more examples of your work" body="Until then we can't tell which requirements you meet. That isn't the same as having gaps. Connect GitHub or confirm a project on your resume." href="/connections" action="Add evidence" />
        </>
      ) : open.length === 0 ? (
        <>
          <RolePicker roles={intelligence.roles} index={roleIndex} onChange={onRole} />
          <Empty title="Your work meets every requirement for this goal" body="Based on the work examples we have now. Optional skills, if any, are on the roadmap." />
        </>
      ) : (
        <>
          <RolePicker roles={intelligence.roles} index={roleIndex} onChange={onRole} />
          {/* Every gap. Side by side (lg+) the list scrolls inside the card so it keeps Skill Proficiency's height;
              stacked on smaller screens it shows at full length. */}
          <ul className="space-y-2.5 lg:-mr-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2 lg:[scrollbar-width:thin]" aria-label={`${open.length} skills to work on`}>
            {open.map((row, i) => (
              <GapRow key={row.skill} row={row} index={i} />
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

// ─── Learning Paths ─────────────────────────────────────────────────────────

const LEVEL_WORD: Record<string, string> = { none: "no experience", Foundational: "Foundational", Working: "Working", Proficient: "Proficient", Advanced: "Advanced" };

/** "From no experience to Working": the catalogue's level window for a resource. */
export function levelWindowText(w: { start: string; reach: string } | undefined): string | null {
  return w ? `From ${LEVEL_WORD[w.start] ?? w.start} to ${LEVEL_WORD[w.reach] ?? w.reach}` : null;
}

function LearningPathsCard({ intelligence }: { intelligence?: IntelligenceDoc }) {
  const recommendations = intelligence?.recommendations ?? [];
  const withResource = recommendations.filter((r) => r.resource).length;
  return (
    <Card
      icon={<GraduationCap aria-hidden className="size-4" />}
      iconClass="bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
      title="Learning Paths"
      href="/learning"
      linkLabel="View all"
      footer={
        recommendations.length > 0
          ? `One per gap, matched to your current level · ${withResource} of ${recommendations.length} with a link we've checked${recommendations.length > withResource ? "; the rest are learnt by building" : ""}`
          : undefined
      }
    >
      {!intelligence ? (
        <Empty {...UPDATING} />
      ) : recommendations.length === 0 ? (
        <Empty title="No recommendations yet" body={intelligence.hasEvidenceBase ? "They appear when your evidence shows a gap that learning can close. Skills you've listed but not shown need proof, not another course." : "Add evidence first, so these fit you."} />
      ) : (
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-3">
          {recommendations.slice(0, 3).map((r, i) => {
            const p = paletteFor(r.skill);
            const levels = levelWindowText(r.resource?.levelWindow);
            return (
              <li key={r.skill} className={`flex items-start gap-2.5 rounded-xl p-2.5 transition-shadow duration-150 hover:shadow-sm ${p.tint}`} data-skill={r.skill}>
                <span aria-hidden className={`flex size-8 shrink-0 items-center justify-center rounded-lg bg-card/80 ${p.chip}`}>
                  {r.resource ? <BookOpen aria-hidden className="size-4" /> : <SkillIcon name={r.skill} className="size-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-semibold text-foreground" title={r.why}>{r.skill}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {r.currentLevel === "Not assessed" ? "not shown yet" : r.currentLevel} → {r.targetLevel}
                    </span>
                  </p>
                  {r.resource ? (
                    <>
                      <a href={r.resource.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[11px] font-medium text-primary hover:underline">
                        <span className="truncate">{r.resource.title}</span>
                        <ExternalLink aria-hidden className="size-3 shrink-0" />
                        <span className="sr-only">(opens in a new tab)</span>
                      </a>
                      {/* Only the catalogue's own facts: type, provider and level window. No duration, rating or module count is invented. */}
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{[r.resource.typeLabel, r.resource.provider, levels].filter(Boolean).join(" · ")}</p>
                      {r.resource.fitReason && <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground" title={r.resource.fitReason}>{r.resource.fitReason}</p>}
                    </>
                  ) : (
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{r.noResourceReason ?? "No checked resource yet: learn by building the project below."}</p>
                  )}
                  {(i === 0 || !r.resource) && r.demonstration && (
                    <p className="mt-1 line-clamp-2 text-[11px] text-foreground/80" title={r.demonstration}>
                      <span className="font-semibold">Then show it: </span>
                      {r.demonstration}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

