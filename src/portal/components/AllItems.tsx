"use client";

import { useMemo, useState } from "react";
import type { Explained, Health } from "@/portal/lib/types";
import { HEALTH_LABEL } from "./Health";
import { ItemCard } from "./ItemCard";

const KINDS = [
  { id: "all", label: "Everything" },
  { id: "pr", label: "Code reviews" },
  { id: "ticket", label: "Tickets" },
  { id: "raid", label: "RAID log" },
] as const;

/** Full, filterable list. Rendered on the client only so filtering is instant; the data is already scoped. */
export function AllItems({ items, isOwner }: { items: Explained[]; isOwner: boolean }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("all");
  const [health, setHealth] = useState<Health | "any">("any");
  const [q, setQ] = useState("");

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(
      (i) =>
        (kind === "all" || i.kind === kind) &&
        (health === "any" || i.health === health) &&
        (!needle || [i.title, i.ref, i.waitingOn, i.project, i.sentence].some((f) => f.toLowerCase().includes(needle)))
    );
  }, [items, kind, health, q]);

  return (
    <section aria-labelledby="everything" className="rounded-2xl border border-border bg-surface-elevated">
      <header className="flex flex-col gap-3 border-b border-border px-5 py-4">
        <h2 id="everything" className="text-lg font-semibold text-foreground">
          Everything open
        </h2>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={kind === k.id}
              onClick={() => setKind(k.id)}
              className={`rounded-full border px-3 py-1 text-sm ${kind === k.id ? "border-foreground bg-foreground text-background" : "border-border text-foreground hover:border-ring"}`}
            >
              {k.label} <span className="tabular-nums opacity-70">{k.id === "all" ? items.length : items.filter((i) => i.kind === k.id).length}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex-1">
            <span className="sr-only">Search</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by title, person or project"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-muted">
            Status
            <select
              value={health}
              onChange={(e) => setHealth(e.target.value as Health | "any")}
              className="rounded-lg border border-border bg-background px-2 py-2 text-sm text-foreground"
            >
              <option value="any">Any</option>
              {(["red", "amber", "green", "grey"] as Health[]).map((h) => (
                <option key={h} value={h}>
                  {HEALTH_LABEL[h]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {shown.length ? (
        <ul className="divide-y divide-border">
          {shown.map((i) => (
            <ItemCard key={i.id} item={i} showOwnerBadge={isOwner} />
          ))}
        </ul>
      ) : (
        <p className="px-5 py-8 text-center text-sm text-muted">Nothing matches these filters.</p>
      )}
      <p className="sr-only" aria-live="polite">
        {shown.length} shown
      </p>
    </section>
  );
}
