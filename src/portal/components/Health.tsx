import type { Health } from "@/portal/lib/types";

export const HEALTH_LABEL: Record<Health, string> = {
  red: "Needs action",
  amber: "Watch",
  green: "On track",
  grey: "Draft",
};

export const HEALTH_MEANING: Record<Health, string> = {
  red: "Something is blocked, late or broken. Someone has to act.",
  amber: "Moving slowly or due soon. Worth a nudge.",
  green: "Moving normally. Nothing to do.",
  grey: "Work in progress that isn't ready yet. Not counted.",
};

const TONE: Record<Health, string> = {
  red: "border-red-700/30 bg-red-50 text-red-800 dark:border-red-400/40 dark:bg-red-950/40 dark:text-red-200",
  amber: "border-amber-700/30 bg-amber-50 text-amber-900 dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-200",
  green: "border-emerald-700/30 bg-emerald-50 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-950/40 dark:text-emerald-200",
  grey: "border-border bg-surface text-muted",
};

export const DOT: Record<Health, string> = {
  red: "bg-red-600 dark:bg-red-400",
  amber: "bg-amber-500 dark:bg-amber-300",
  green: "bg-emerald-600 dark:bg-emerald-400",
  grey: "bg-zinc-400",
};

/** Colour is never the only signal: every badge carries its word. */
export function HealthBadge({ health, className = "" }: { health: Health; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE[health]} ${className}`}>
      <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[health]}`} />
      {HEALTH_LABEL[health]}
    </span>
  );
}
