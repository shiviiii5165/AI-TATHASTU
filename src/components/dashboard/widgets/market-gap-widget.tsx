import { Check, X } from "lucide-react";

import type { MarketGap, MarketGapCell, MarketGapEvidence, MarketGapSkill } from "@/lib/dashboard/types";

/**
 * Renders the worker's market-gap JSON with fixed wording. Every number is copied from the JSON, which carries its
 * basis (JDs and companies); nothing is generated here. Presence and demonstrated evidence are always shown apart.
 */
const EVIDENCE_STYLE: Record<MarketGapEvidence, string> = {
  verified: "bg-emerald-50 text-emerald-800",
  demonstrated: "bg-emerald-50 text-emerald-800",
  claimed: "bg-amber-50 text-amber-800",
  inferred: "bg-slate-100 text-slate-700",
};

export function MarketGapWidget({ gap }: { gap: MarketGap }) {
  const { required, readiness, roadmap } = gap;
  const fresher = gap.package?.byExperience["0-2 yrs"];
  const low = gap.dataQuality?.tier === "low";
  return (
    <div className="space-y-4 text-sm">
      {low && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
          Low data: few {gap.roleLabel} job descriptions exist, so figures below are counts, not percentages.
        </p>
      )}
      <div className="text-muted-foreground">
        <p>
          Present in your profile: <strong className="text-foreground">{required.have} of {required.total}</strong> required skills.
        </p>
        {readiness && (
          <p>
            Demonstrated or verified: <strong className="text-foreground">{readiness.demonstrated.count} of {readiness.demonstrated.of}</strong>
            {" "}<span className="text-xs">(skills you list but haven&apos;t shown in work count as claimed)</span>
          </p>
        )}
        <p className="text-xs">Based on {gap.basis}.</p>
      </div>

      <SkillList title="Must-have" hint="asked by 50% or more of companies" items={required.mustHave} />
      <SkillList title="Strong preference" hint="20–50% of companies, most asked first" items={required.strongPreference} />

      {gap.alsoHave.length > 0 && (
        <p>
          <span className="font-medium">Also have:</span>{" "}
          <span className="text-muted-foreground">{gap.alsoHave.map((s) => `${s.skill} (${s.share})`).join(", ")}</span>
        </p>
      )}

      {roadmap ? (
        <div>
          <p className="font-medium">Your roadmap</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
            {roadmap.foundations.length > 0 && <li>Foundations: {roadmap.foundations.map((s) => s.skill).join(", ")}</li>}
            {roadmap.core.length > 0 && <li>Core role skills: {roadmap.core.map((s) => `${s.skill} (${s.share})`).join(", ")}</li>}
            {roadmap.tools.length > 0 && <li>Tools &amp; frameworks: {roadmap.tools.map((s) => s.skill).join(", ")}</li>}
            {roadmap.projects.map((p) => (
              <li key={p.title}>Project: {p.uses.join(" + ")} <span className="text-xs">({p.why})</span></li>
            ))}
            {roadmap.specialisation && <li>Specialisation: {roadmap.specialisation.name}</li>}
            {roadmap.proof.length > 0 && <li>Prove it: add work that shows {roadmap.proof.map((s) => s.skill).join(", ")}</li>}
          </ol>
        </div>
      ) : (
        gap.topToAdd.length > 0 && (
          <p>
            <span className="font-medium">Add next:</span>{" "}
            <span className="text-muted-foreground">{gap.topToAdd.map((s) => `${s.skill} (${s.share} of companies)`).join(", ")}</span>
          </p>
        )
      )}

      {gap.rising.major.length > 0 && (
        <p>
          <span className="font-medium">Rising fastest:</span>{" "}
          <span className="text-muted-foreground">
            {gap.rising.major.map((t) => `${t.skill} ${t.before} → ${t.after}`).join(", ")} of JDs (before 2025 → 2025+)
          </span>
        </p>
      )}

      {gap.relatedRoleEstimate && (
        <p className="text-xs text-muted-foreground">
          {gap.relatedRoleEstimate.label} ({gap.relatedRoleEstimate.jds} JDs):{" "}
          {gap.relatedRoleEstimate.topSkills.slice(0, 6).map((s) => `${s.skill} ${s.share}`).join(", ")}
        </p>
      )}

      <div>
        <p className="font-medium">Expected package (India)</p>
        <PackageLine label="All levels" cell={gap.package?.role} />
        {fresher && <PackageLine label="Freshers (0–2 yrs)" cell={fresher} />}
        <p className="mt-1 text-xs text-muted-foreground">{gap.notShown.join(" ")}</p>
      </div>
    </div>
  );
}

function SkillList({ title, hint, items }: { title: string; hint: string; items: MarketGapSkill[] }) {
  return (
    <div>
      <p className="font-medium">
        {title} <span className="text-xs font-normal text-muted-foreground">· {hint}</span>
      </p>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">None: no skill reaches this level for this role.</p>
      ) : (
        <ul className="mt-1 grid gap-1">
          {items.map((s) => (
            <li key={s.skill} className="flex items-start gap-2">
              {s.have ? (
                <Check aria-label="In your profile" className="mt-0.5 size-4 shrink-0 text-emerald-700" />
              ) : (
                <X aria-label="Missing" className="mt-0.5 size-4 shrink-0 text-[#617493]" />
              )}
              <span>
                {s.skill}
                {s.via === "implied" && s.impliedBy && (
                  <span className="text-xs text-muted-foreground"> (implied by {s.impliedBy.join(", ")})</span>
                )}
                <span className="text-xs text-muted-foreground"> · {s.share}</span>
                {s.evidence && <span className={`ml-1 rounded px-1 text-xs ${EVIDENCE_STYLE[s.evidence]}`}>{s.evidence}</span>}
                {s.underReview && <span className="ml-1 rounded bg-amber-50 px-1 text-xs text-amber-800">under review</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PackageLine({ label, cell }: { label: string; cell?: MarketGapCell }) {
  if (!cell || !cell.shown) {
    return (
      <p className="text-muted-foreground">
        {label}: not enough salary data{cell ? ` (${cell.rows} JDs / ${cell.companies} companies)` : ""}
      </p>
    );
  }
  return (
    <p className="text-muted-foreground">
      {label}: {cell.earlyEstimate ? "early estimate " : ""}
      <strong className="text-foreground">{cell.p25}–{cell.p75} LPA</strong> (median {cell.p50}; {cell.rows} JDs from {cell.companies} companies)
    </p>
  );
}
