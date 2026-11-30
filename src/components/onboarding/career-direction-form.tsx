"use client";

import {
  Activity,
  AudioLines,
  BarChart3,
  Bot,
  Box,
  Brain,
  Boxes,
  Bug,
  Check,
  Cloud,
  Code2,
  Coffee,
  Columns3,
  Compass,
  Cpu,
  Database,
  DatabaseZap,
  FlaskConical,
  Globe,
  Hash,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  MessageSquare,
  Microchip,
  Network,
  Pencil,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SquareTerminal,
  Users,
  Waypoints,
  Wrench,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { saveCareerDirection } from "@/app/onboarding/actions";
import { ContinueForm } from "@/components/onboarding/continue-form";
import { SaveStatusText } from "@/components/onboarding/save-status";
import { Input } from "@/components/ui/input";
import { useAutosave } from "@/hooks/use-autosave";
import { CAREER_ROLES, RETIRED_CAREER_ROLES, searchCareerRoles, suggestCareerRoles } from "@/lib/onboarding/catalog";
import { cn } from "@/lib/utils";

const OTHER_DEBOUNCE_MS = 700;

const ROLE_ICONS: Record<string, React.ElementType> = {
  generative_ai_engineer: Brain,
  ml_engineer: BarChart3,
  ai_engineer: Code2,
  ai_researcher: FlaskConical,
  data_scientist: Database,
  deep_learning_engineer: Network,
  mlops_engineer: Settings,
  nlp_engineer: MessageSquare,
  computer_vision_engineer: ImageIcon,
  robotics_ai_engineer: Bot,
  rl_engineer: Zap,
  ai_product_founder: Box,
  still_exploring: Compass,
  llm_application_engineer: Sparkles,
  llm_model_engineer: Cpu,
  llmops_engineer: Activity,
  ai_agent_engineer: Workflow,
  multimodal_ai_engineer: Layers,
  speech_ai_engineer: AudioLines,
  graph_ai_engineer: Network,
  ai_infrastructure_engineer: Server,
  ai_evaluation_safety_engineer: ShieldCheck,
  edge_federated_ai_engineer: Smartphone,
  software_engineer: SquareTerminal,
  qa_test_engineer: Bug,
  frontend_developer: LayoutTemplate,
  backend_developer: Server,
  data_engineer: Waypoints,
  full_stack_developer: Layers,
  mobile_developer: Smartphone,
  devops_cloud_engineer: Cloud,
  java_developer: Coffee,
  dotnet_developer: Hash,
  python_developer: Code2,
  engineering_manager: Users,
  embedded_firmware_engineer: Microchip,
  platform_infrastructure_engineer: Boxes,
  cyber_security_engineer: ShieldCheck,
  distributed_systems_engineer: Globe,
  database_administrator: HardDrive,
  data_architect: DatabaseZap,
  salesforce_developer: Columns3,
  servicenow_developer: Wrench,
  prompt_engineer: MessageSquare,
  forward_deployed_engineer: Workflow,
};

const SUGGEST_MIN_CHARS = 2;

/** Bolds the first occurrence of the query in a suggestion label. */
function HighlightMatch({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-extrabold text-[#FF2A85]">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

export function CareerDirectionForm({ initialRoles, initialOther }: { initialRoles: string[]; initialOther: string }) {
  // Ordered: index 0 is the primary direction.
  const [selected, setSelected] = useState<string[]>(initialRoles);
  const [other, setOther] = useState(initialOther);
  const [query, setQuery] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { status, error, save, retry } = useAutosave(saveCareerDirection);
  const otherTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(otherTimer.current), []);

  // A retired direction the user already chose stays visible (and selected) so it is never lost.
  const retiredChosen = useMemo(
    () => RETIRED_CAREER_ROLES.filter((r) => initialRoles.includes(r.id)),
    [initialRoles],
  );
  const visible = useMemo(() => {
    const matches = searchCareerRoles(query);
    return query.trim() ? matches : [...matches, ...retiredChosen];
  }, [query, retiredChosen]);

  const suggestions = useMemo(() => suggestCareerRoles(query), [query]);
  const showSuggestions = suggestOpen && query.trim().length >= SUGGEST_MIN_CHARS && suggestions.length > 0;

  function changeQuery(value: string) {
    setQuery(value);
    setSuggestOpen(true);
    setActiveIndex(-1);
  }

  function pickSuggestion(id: string) {
    if (!selected.includes(id)) commit([...selected, id]);
    setQuery("");
    setSuggestOpen(false);
    setActiveIndex(-1);
  }

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      if (showSuggestions) {
        e.preventDefault();
        setSuggestOpen(false);
      }
      return;
    }
    if (!showSuggestions) {
      if (e.key === "ArrowDown" && query.trim().length >= SUGGEST_MIN_CHARS) setSuggestOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      pickSuggestion(suggestions[activeIndex].id);
    }
  }

  function commit(roles: string[], otherText = other) {
    clearTimeout(otherTimer.current);
    otherTimer.current = undefined;
    setSelected(roles);
    void save({ roles, other: otherText.trim() });
  }

  function toggle(id: string) {
    commit(selected.includes(id) ? selected.filter((r) => r !== id) : [...selected, id]);
  }

  function changeOther(value: string) {
    setOther(value);
    clearTimeout(otherTimer.current);
    otherTimer.current = setTimeout(() => {
      otherTimer.current = undefined;
      void save({ roles: selected, other: value.trim() });
    }, OTHER_DEBOUNCE_MS);
  }

  function applyQueryAsOther() {
    const value = query.trim();
    setOther(value);
    changeQuery("");
    setSuggestOpen(false);
    commit(selected, value);
  }

  const canContinue = selected.length > 0 || other.trim().length > 0;

  return (
    <>
      {/* Search Input matching reference UI */}
      <div className="mt-6 max-w-full">
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            id="role-search"
            type="search"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => setSuggestOpen(false)}
            role="combobox"
            aria-expanded={showSuggestions}
            aria-controls="role-search-suggestions"
            aria-autocomplete="list"
            aria-activedescendant={showSuggestions && activeIndex >= 0 ? `role-suggestion-${suggestions[activeIndex].id}` : undefined}
            placeholder="Search roles or skills"
            aria-label="Search roles or skills"
            aria-describedby="role-search-count"
            className="h-11 rounded-xl sm:rounded-2xl border-slate-200 bg-white pr-10 pl-10 text-sm shadow-xs transition-colors focus-visible:border-[#FF2A85] focus-visible:ring-2 focus-visible:ring-[#FF2A85]/20 [&::-webkit-search-cancel-button]:hidden"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              onClick={() => changeQuery("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 flex size-9 min-h-[36px] min-w-[36px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 touch-manipulation"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
          {showSuggestions && (
            <ul
              id="role-search-suggestions"
              role="listbox"
              aria-label="Suggested roles"
              className="absolute top-full right-0 left-0 z-20 mt-1.5 overflow-hidden rounded-xl sm:rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xs"
            >
              {suggestions.map((role, i) => {
                const Icon = ROLE_ICONS[role.id] ?? Brain;
                const isSelected = selected.includes(role.id);
                return (
                  <li
                    key={role.id}
                    id={`role-suggestion-${role.id}`}
                    role="option"
                    aria-selected={i === activeIndex}
                    // mousedown keeps focus in the input, so blur doesn't close the list before the pick.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSuggestion(role.id);
                    }}
                    onMouseEnter={() => setActiveIndex(i)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 px-3.5 py-2 text-left transition-colors duration-100",
                      i === activeIndex ? "bg-slate-50" : "bg-white",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 stroke-[1.75] text-slate-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#0F172A]">
                        <HighlightMatch text={role.label} query={query} />
                      </span>
                      <span className="block truncate text-xs text-slate-500">{role.blurb}</span>
                    </span>
                    {isSelected && <Check aria-label="Selected" className="size-4 shrink-0 stroke-[2.5] text-[#FF2A85]" />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p id="role-search-count" aria-live="polite" className="sr-only">
          {query ? `${visible.length} of ${CAREER_ROLES.length} roles match` : `${CAREER_ROLES.length} roles`}
        </p>
      </div>

      {/* 3-Column Roles Grid matching reference screenshot */}
      {visible.length > 0 ? (
        <ul className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3.5" aria-label="Career directions">
          {visible.map((role) => {
            const isSelected = selected.includes(role.id);
            const Icon = ROLE_ICONS[role.id] ?? Brain;

            return (
              <li key={role.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggle(role.id)}
                  className={cn(
                    "group relative flex w-full items-center justify-between gap-3.5 rounded-2xl bg-white p-3.5 sm:p-4 text-left transition-all duration-200 cursor-pointer touch-manipulation",
                    "hover:border-slate-300 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF2A85] active:scale-[0.99]",
                    isSelected
                      ? "border-2 border-[#FF2A85] shadow-xs"
                      : "border border-slate-200/90"
                  )}
                >
                  {/* Left: Icon Badge */}
                  <div
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors",
                      isSelected
                        ? "border-slate-100 bg-slate-50 text-slate-900"
                        : "border-slate-100 bg-slate-50 text-slate-700 group-hover:bg-slate-100/70"
                    )}
                  >
                    <Icon className="size-5 stroke-[1.75]" />
                  </div>

                  {/* Center: Title + Subtitle */}
                  <div className="min-w-0 flex-1">
                    <span className="block font-sans font-bold text-sm sm:text-[0.9375rem] text-[#0F172A] leading-tight line-clamp-2">
                      {role.label}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500 font-normal leading-snug line-clamp-2">
                      {role.blurb}
                    </span>
                  </div>

                  {/* Right: Circular Checkbox Indicator */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full transition-all duration-150",
                      isSelected
                        ? "bg-[#FF2A85] text-white"
                        : "border border-slate-300 bg-white group-hover:border-slate-400"
                    )}
                  >
                    {isSelected && <Check className="size-3 stroke-[3]" />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="mt-6 max-w-xl rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-7 text-center sm:text-left">
          <p className="font-sans font-bold text-base text-[#0F172A]">No role matches “{query.trim()}”.</p>
          <p className="mt-1 text-sm text-slate-500">
            You can use this as your custom direction. We&apos;ll tailor intelligence and opportunities around it.
          </p>
          <button
            type="button"
            onClick={applyQueryAsOther}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#FF6B4A] to-[#FF2A85] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
          >
            Use “{query.trim()}” as my direction
          </button>
        </div>
      )}

      {/* Custom other input matching reference with Pencil icon */}
      <div className="mt-6 max-w-full">
        <label htmlFor="career-other" className="block text-xs font-semibold text-slate-700">
          Other direction (optional)
        </label>
        <div className="relative mt-2">
          <Pencil aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            id="career-other"
            value={other}
            maxLength={120}
            onChange={(e) => changeOther(e.target.value)}
            onBlur={() => {
              if (otherTimer.current) commit(selected);
            }}
            placeholder="Describe your goal"
            className="h-11 rounded-xl sm:rounded-2xl border-slate-200 bg-white pl-10 text-sm shadow-xs transition-colors focus-visible:border-[#FF2A85] focus-visible:ring-2 focus-visible:ring-[#FF2A85]/20"
          />
        </div>
      </div>

      {/* Sticky continue footer matching reference layout */}
      <ContinueForm
        persona="student"
        step="career_direction"
        canContinue={canContinue}
        hint="Select at least one option"
        status={<SaveStatusText status={status} error={error} onRetry={retry} />}
      />
    </>
  );
}
