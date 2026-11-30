import { Check, X } from "lucide-react";

import type { MarketGap, MarketGapCell, MarketGapSkill } from "@/lib/dashboard/types";

/**
 * Renders the worker's market-gap JSON with fixed wording. Every number is copied from the JSON, which carries its
 * basis (JDs and companies); nothing is generated here.
 */
export function MarketGapWidget({ gap }: { gap: MarketGap }) {
  const { required } = gap;
  const fresher = gap.package?.byExperience["0-2 yrs"];
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        You have <strong className="text-foreground">{required.have} of {required.total}</strong> skills {gap.roleLabel} job
        descriptions ask for. <span className="text-xs">Based on {gap.basis}.</span>
      </p>

      <SkillList title="Must-have" hint="asked by 50% or more of companies" items={required.mustHave} />
      <SkillList title="Strong preference" hint="20–50% of companies, most asked first" items={required.strongPreference} />

      {gap.alsoHave.length > 0 && (
        <p>
          <span className="font-medium">Also have:</span>{" "}
          <span className="text-muted-foreground">{gap.alsoHave.map((s) => `${s.skill} (${s.share})`).join(", ")}</span>
        </p>
      )}

      {gap.topToAdd.length > 0 && (
        <p>
          <span className="font-medium">Add next:</span>{" "}
          <span className="text-muted-foreground">{gap.topToAdd.map((s) => `${s.skill} (${s.share} of companies)`).join(", ")}</span>
        </p>
      )}

      {gap.rising.major.length > 0 && (
        <p>
          <span className="font-medium">Rising fastest:</span>{" "}
          <span className="text-muted-foreground">
            {gap.rising.major.map((t) => `${t.skill} ${t.before} → ${t.after}`).join(", ")} of JDs (before 2025 → 2025+)
          </span>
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
      <ul className="mt-1 grid gap-1">
        {items.map((s) => (
          <li key={s.skill} className="flex items-start gap-2">
            {s.have ? (
              <Check aria-label="You have this" className="mt-0.5 size-4 shrink-0 text-emerald-700" />
            ) : (
              <X aria-label="Missing" className="mt-0.5 size-4 shrink-0 text-[#617493]" />
            )}
            <span>
              {s.skill}
              {s.via === "implied" && s.impliedBy && (
                <span className="text-xs text-muted-foreground"> (implied by {s.impliedBy.join(", ")})</span>
              )}
              <span className="text-xs text-muted-foreground"> · {s.share}</span>
              {s.underReview && <span className="ml-1 rounded bg-amber-50 px-1 text-xs text-amber-800">under review</span>}
            </span>
          </li>
        ))}
      </ul>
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
