import type { ReactNode } from "react";
import { diffDigest, plural, RAID_MEANING, type Changes, type Summary } from "@/portal/lib/explain";
import type { Digest, Explained, Health } from "@/portal/lib/types";
import { AllItems } from "./AllItems";
import { DOT, HEALTH_LABEL, HEALTH_MEANING, HealthBadge } from "./Health";
import { ItemCard } from "./ItemCard";

/** Long attention lists overwhelm; the rest is one click away (and in "Everything open"). */
const ATTENTION_SHOWN = 6;

function Panel({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-border bg-surface-elevated">
      <header className="border-b border-border px-5 py-4">
        <h2 id={id} className="text-lg font-semibold text-foreground">
          {title}
        </h2>
        {hint ? <p className="mt-0.5 text-sm text-muted">{hint}</p> : null}
      </header>
      {children}
    </section>
  );
}

function Headline({ summary }: { summary: Summary }) {
  const overall: Health = summary.counts.red ? "red" : summary.counts.amber ? "amber" : "green";
  return (
    <section aria-labelledby="headline" className="rounded-2xl border border-border bg-surface-elevated p-6">
      <div className="flex items-start gap-4">
        <span aria-hidden className={`mt-2 h-3.5 w-3.5 shrink-0 rounded-full ${DOT[overall]}`} />
        <div>
          <h2 id="headline" className="text-2xl font-semibold leading-tight text-foreground">
            {summary.headline}
          </h2>
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Count by status">
            {(["red", "amber", "green"] as Health[]).map((h) => (
              <li key={h} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm">
                <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[h]}`} />
                <span className="font-semibold tabular-nums text-foreground">{summary.counts[h]}</span>
                <span className="text-muted">{HEALTH_LABEL[h].toLowerCase()}</span>
              </li>
            ))}
            {summary.counts.grey ? (
              <li className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm text-muted">
                {plural(summary.counts.grey, "draft")} not counted
              </li>
            ) : null}
          </ul>
        </div>
      </div>
    </section>
  );
}

function WaitingOn({ summary }: { summary: Summary }) {
  const max = Math.max(1, ...summary.waitingOn.map((p) => p.items.length));
  return (
    <Panel id="waiting" title="Who is waiting on whom" hint="The person who has to act next on each item.">
      {summary.waitingOn.length ? (
        <ul className="divide-y divide-border">
          {summary.waitingOn.map((p) => (
            <li key={p.name} className="px-5 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-foreground">{p.name}</span>
                <span className="text-sm tabular-nums text-muted">
                  {plural(p.items.length, "item")}
                  {p.red ? `, ${p.red} need${p.red === 1 ? "s" : ""} action` : ""}
                </span>
              </div>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-surface" style={{ width: `${(p.items.length / max) * 100}%` }} aria-hidden>
                <span className={DOT.red} style={{ flexGrow: p.red }} />
                <span className={DOT.amber} style={{ flexGrow: p.amber }} />
                <span className={DOT.green} style={{ flexGrow: p.items.length - p.red - p.amber }} />
              </div>
              <p className="mt-1.5 truncate text-xs text-muted">{p.items.map((i) => i.ref).join(" · ")}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-8 text-center text-sm text-muted">Nobody is holding anything up.</p>
      )}
    </Panel>
  );
}

function Projects({ summary, formatDay }: { summary: Summary; formatDay: (iso: string) => string }) {
  return (
    <Panel id="projects" title="Projects" hint="Each project takes the colour of its most urgent item.">
      <ul className="grid gap-3 p-5 sm:grid-cols-2">
        {summary.projects.map((p) => (
          <li key={p.name} className="rounded-xl border border-border bg-background p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{p.name}</span>
              <HealthBadge health={p.health} />
            </div>
            <p className="mt-2 text-sm text-muted">
              {[p.counts.tickets && plural(p.counts.tickets, "ticket"), p.counts.prs && plural(p.counts.prs, "code review"), p.counts.raid && plural(p.counts.raid, "RAID item")]
                .filter(Boolean)
                .join(", ")}
            </p>
            <p className="mt-1 text-sm text-muted">
              {p.attention ? `${plural(p.attention, "item")} to look at` : "Nothing to look at"}
              {p.nextDue ? ` · next due ${formatDay(p.nextDue.date)} (${p.nextDue.ref})` : ""}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function ChangeList({ title, items }: { title: string; items: { ref: string; title: string; health?: Health }[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-foreground">
        {title} <span className="font-normal tabular-nums text-muted">{items.length}</span>
      </h3>
      {items.length ? (
        <ul className="mt-2 space-y-1.5 text-sm">
          {items.slice(0, 8).map((i) => (
            <li key={i.ref} className="flex gap-2">
              <span className="shrink-0 font-mono text-xs leading-5 text-gold-ink">{i.ref}</span>
              <span className="text-foreground">{i.title}</span>
            </li>
          ))}
          {items.length > 8 ? <li className="text-muted">and {items.length - 8} more</li> : null}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">None.</p>
      )}
    </div>
  );
}

function WhatChanged({ changes, formatDay }: { changes: Changes | null; formatDay: (iso: string) => string }) {
  return (
    <Panel
      id="changes"
      title={changes ? `What changed since ${formatDay(changes.since)}` : "What changed this week"}
      hint="Compared with the data from about a week ago."
    >
      {changes ? (
        <div className="grid gap-6 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <ChangeList title="New" items={changes.opened} />
          <ChangeList title="Finished or closed" items={changes.closed} />
          <ChangeList title="Newly at risk" items={changes.newlyAtRisk} />
          <ChangeList title="Improved" items={changes.improved} />
        </div>
      ) : (
        <p className="px-5 py-6 text-sm text-muted">This fills in from tomorrow, once there is an earlier day to compare with.</p>
      )}
    </Panel>
  );
}

function Glossary() {
  return (
    <details className="rounded-2xl border border-border bg-surface-elevated px-5 py-4 text-sm">
      <summary className="cursor-pointer font-semibold text-foreground">What do these words mean?</summary>
      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {(["red", "amber", "green", "grey"] as Health[]).map((h) => (
          <div key={h}>
            <dt>
              <HealthBadge health={h} />
            </dt>
            <dd className="mt-1 text-muted">{HEALTH_MEANING[h]}</dd>
          </div>
        ))}
        <div>
          <dt className="font-semibold text-foreground">Code review (pull request)</dt>
          <dd className="mt-1 text-muted">A finished piece of code waiting for a second person to check it before it goes live.</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">Ticket</dt>
          <dd className="mt-1 text-muted">A task in Jira: something someone has to do.</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">Automatic checks</dt>
          <dd className="mt-1 text-muted">Tests that run by themselves on new code and catch mistakes early.</dd>
        </div>
        <div>
          <dt className="font-semibold text-foreground">RAID log</dt>
          <dd className="mt-1 text-muted">
            {Object.values(RAID_MEANING)
              .map((m) => `${m.label}: ${m.meaning.toLowerCase()}`)
              .join(" ")}
          </dd>
        </div>
      </dl>
    </details>
  );
}

export function Dashboard({
  summary,
  weekAgo,
  isOwner,
}: {
  summary: Summary;
  weekAgo: Digest | null;
  isOwner: boolean;
}) {
  // Due dates and digest dates are whole calendar days, stored as UTC midnight: format them in UTC.
  const formatDay = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));
  const changes = weekAgo ? diffDigest(weekAgo, summary.items) : null;
  const attention: Explained[] = summary.attention;
  return (
    <div className="space-y-6">
      <Headline summary={summary} />
      <Panel
        id="attention"
        title="Needs attention"
        hint={attention.length ? "Most urgent first. Each one says what is happening and who has to act." : undefined}
      >
        {attention.length ? (
          <>
            <ul className="divide-y divide-border">
              {attention.slice(0, ATTENTION_SHOWN).map((i) => (
                <ItemCard key={i.id} item={i} showOwnerBadge={isOwner} />
              ))}
            </ul>
            {attention.length > ATTENTION_SHOWN ? (
              <details className="group border-t border-border">
                <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-foreground hover:bg-surface">
                  <span className="group-open:hidden">Show {attention.length - ATTENTION_SHOWN} more</span>
                  <span className="hidden group-open:inline">Show fewer</span>
                </summary>
                <ul className="divide-y divide-border border-t border-border">
                  {attention.slice(ATTENTION_SHOWN).map((i) => (
                    <ItemCard key={i.id} item={i} showOwnerBadge={isOwner} />
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-muted">Nothing needs attention. Everything open is moving normally.</p>
        )}
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <WaitingOn summary={summary} />
        <Projects summary={summary} formatDay={formatDay} />
      </div>
      <WhatChanged changes={changes} formatDay={formatDay} />
      <AllItems items={summary.items} isOwner={isOwner} />
      <Glossary />
    </div>
  );
}
