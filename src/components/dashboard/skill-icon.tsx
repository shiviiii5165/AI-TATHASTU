import {
  Blocks, BotMessageSquare, Boxes, BrainCircuit, ChartLine, Cloud, Code2, Cpu, Database, Dices, FileSearch, FlaskConical, Grid3x3,
  Infinity as InfinityIcon, Layers, MessageSquareText, Network, Plug, ScanEye, ServerCog, Shapes, ShieldCheck, Sigma, SlidersHorizontal, TestTube, Workflow,
  type LucideIcon,
} from "lucide-react";
import {
  siApachespark, siDjango, siDocker, siFastapi, siFlask, siGit, siGooglecloud, siHuggingface, siJavascript, siJupyter, siKeras, siKubernetes,
  siLangchain, siLinux, siMlflow, siMongodb, siMysql, siNextdotjs, siNodedotjs, siNumpy, siOpencv, siPandas, siPostgresql, siPython, siPytorch,
  siReact, siRedis, siScikitlearn, siTensorflow, siTerraform, siTypescript,
  type SimpleIcon,
} from "simple-icons";

/**
 * One icon per skill: the technology's own logo when it has one (simple-icons, imported one by one so only these ship),
 * otherwise a Lucide symbol for the concept. Picked from the name only: a hint at the area, never a claim about the user.
 */
const BRANDS: [RegExp, SimpleIcon][] = [
  [/^pytorch$/, siPytorch],
  [/^tensorflow$/, siTensorflow],
  [/^scikit-?learn$|^sklearn$/, siScikitlearn],
  [/^keras$/, siKeras],
  [/^python$/, siPython],
  [/^pandas$/, siPandas],
  [/^numpy$/, siNumpy],
  [/^opencv$/, siOpencv],
  [/hugging ?face|transformers/, siHuggingface],
  [/^langchain$/, siLangchain],
  [/^mlflow$/, siMlflow],
  [/^jupyter/, siJupyter],
  [/spark/, siApachespark],
  [/^docker$/, siDocker],
  [/^kubernetes$/, siKubernetes],
  [/^terraform$/, siTerraform],
  [/^(gcp|google cloud)/, siGooglecloud],
  [/^postgres/, siPostgresql],
  [/^mysql$/, siMysql],
  [/^mongo/, siMongodb],
  [/^redis$/, siRedis],
  [/^react/, siReact],
  [/^next\.?js$/, siNextdotjs],
  [/^node\.?js$/, siNodedotjs],
  [/^typescript$/, siTypescript],
  [/^javascript$/, siJavascript],
  [/^fastapi$/, siFastapi],
  [/^flask$/, siFlask],
  [/^django$/, siDjango],
  [/^linux$/, siLinux],
  [/^git$/, siGit],
];

const CONCEPTS: [RegExp, LucideIcon][] = [
  [/deploy|serving|inference/, ServerCog],
  [/mlops|pipeline|airflow|orchestration/, Workflow],
  [/ci\/cd|continuous/, InfinityIcon],
  [/deep learning|neural/, Network],
  [/machine learning|^ml$/, BrainCircuit],
  [/large language|llm|prompt|agent|generative/, BotMessageSquare],
  [/\brag\b|retrieval|search/, FileSearch],
  [/embedding|vector/, Shapes],
  [/natural language|nlp|text/, MessageSquareText],
  [/vision|image/, ScanEye],
  [/statistic/, Sigma],
  [/probability/, Dices],
  [/algebra|matri|calculus|math/, Grid3x3],
  [/feature/, SlidersHorizontal],
  [/experiment|evaluation|a\/b/, FlaskConical],
  [/analy|visuali|dashboard/, ChartLine],
  [/sql|database|data model|warehouse/, Database],
  [/aws|azure|cloud/, Cloud],
  [/cuda|gpu|tensorrt|onnx|edge|quantization/, Cpu],
  [/distributed|scal/, Boxes],
  [/security|privacy|safety/, ShieldCheck],
  [/test/, TestTube],
  [/api|rest|graphql/, Plug],
  [/system design|architecture/, Blocks],
  [/html|css|frontend|ui/, Layers],
];

/** Dark brand marks (Next.js, Flask…) follow the text colour so they stay visible in dark mode. */
function isDark(hex: string): boolean {
  const n = parseInt(hex, 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 60;
}

export function skillBrand(name: string): SimpleIcon | null {
  const n = name.trim().toLowerCase();
  return BRANDS.find(([re]) => re.test(n))?.[1] ?? null;
}

export function SkillIcon({ name, className }: { name: string; className: string }) {
  const brand = skillBrand(name);
  if (brand) {
    return (
      <svg aria-hidden viewBox="0 0 24 24" className={className} fill={isDark(brand.hex) ? "currentColor" : `#${brand.hex}`} data-icon={brand.slug}>
        <path d={brand.path} />
      </svg>
    );
  }
  const n = name.toLowerCase();
  const Icon = CONCEPTS.find(([re]) => re.test(n))?.[1] ?? Code2;
  return <Icon aria-hidden className={className} strokeWidth={1.75} />;
}

/** The neutral tile every skill icon sits on, so logos and symbols line up in one system. */
export function SkillIconTile({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-6 rounded-md" : "size-8 rounded-lg";
  const icon = size === "sm" ? "size-3.5" : "size-4";
  return (
    <span aria-hidden className={`flex ${box} shrink-0 items-center justify-center bg-muted/70 text-foreground/70 ring-1 ring-inset ring-border/60`}>
      <SkillIcon name={name} className={icon} />
    </span>
  );
}
