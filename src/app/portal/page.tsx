import type { ReactNode } from "react";
import Container from "@/components/ui/Container";
import { requireUser } from "@/lib/portal/session";
import { loadSnapshot, scopeSnapshot, type PullRequest, type RaidItem, type RaidType, type Ticket } from "@/lib/portal/snapshot";
import { logout } from "./actions";

export const metadata = { title: "PM dashboard" };

const STALE_AFTER_MINUTES = 60;
const TZ = "Asia/Kolkata";

function formatWhen(iso: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TZ }).format(new Date(iso));
}

function ago(iso: string, now: number) {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const HIGH = /^(highest|high|critical|blocker|p0|p1)$/i;

function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "good" | "brand" }) {
  const tones = {
    neutral: "border-border bg-surface text-muted",
    warn: "border-burgundy/30 bg-burgundy/5 text-burgundy dark:text-gold-light",
    good: "border-emerald-600/30 bg-emerald-600/5 text-emerald-700 dark:text-emerald-300",
    brand: "border-gold-ink/30 bg-gold/10 text-gold-ink",
  } as const;
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-elevated p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-2 text-3xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );
}

function Panel({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-border bg-surface-elevated">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 id={id} className="text-base font-semibold text-foreground">{title}</h2>
        <span className="text-sm tabular-nums text-muted">{count}</span>
      </header>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-muted">{children}</p>;
}

function TicketRow({ t, now }: { t: Ticket; now: number }) {
  return (
    <li className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
      <a href={t.url} target="_blank" rel="noopener noreferrer" className="shrink-0 font-mono text-sm text-gold-ink hover:underline">{t.key}</a>
      <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={t.title}>{t.title}</span>
      <span className="flex shrink-0 flex-wrap items-center gap-2">
        {t.priority ? <Pill tone={HIGH.test(t.priority) ? "warn" : "neutral"}>{t.priority}</Pill> : null}
        <Pill tone={t.statusCategory === "in_progress" ? "brand" : "neutral"}>{t.status || "Open"}</Pill>
        <span className="w-16 text-right text-xs text-muted">{ago(t.updatedAt, now)}</span>
      </span>
    </li>
  );
}

function PrRow({ p, now }: { p: PullRequest; now: number }) {
  return (
    <li className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
      <a href={p.url} target="_blank" rel="noopener noreferrer" className="shrink-0 font-mono text-sm text-gold-ink hover:underline">
        {p.repo.split("/").pop()}#{p.number}
      </a>
      <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={p.title}>{p.title}</span>
      <span className="flex shrink-0 flex-wrap items-center gap-2">
        {p.requestedFromMe ? <Pill tone="warn">Your review</Pill> : null}
        {p.draft ? <Pill>Draft</Pill> : null}
        {p.author ? <span className="text-xs text-muted">{p.author}</span> : null}
        <span className="w-16 text-right text-xs text-muted">{ago(p.createdAt, now)}</span>
      </span>
    </li>
  );
}

const RAID_ORDER: { type: RaidType; label: string }[] = [
  { type: "risk", label: "Risks" },
  { type: "assumption", label: "Assumptions" },
  { type: "issue", label: "Issues" },
  { type: "dependency", label: "Dependencies" },
];

function RaidColumn({ label, items }: { label: string; items: RaidItem[] }) {
  return (
    <div className="border-border p-5 [&:not(:last-child)]:border-b md:[&:not(:last-child)]:border-b-0 md:[&:not(:last-child)]:border-r">
      <h3 className="flex items-baseline justify-between text-sm font-semibold text-foreground">
        {label} <span className="tabular-nums font-normal text-muted">{items.length}</span>
      </h3>
      {items.length ? (
        <ul className="mt-3 space-y-3">
          {items.map((x) => (
            <li key={x.key} className="text-sm">
              <a href={x.url} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-gold-ink hover:underline">{x.key}</a>
              <p className="mt-0.5 text-foreground">{x.title}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                {x.priority ? <Pill tone={HIGH.test(x.priority) ? "warn" : "neutral"}>{x.priority}</Pill> : null}
                {x.status ? <span>{x.status}</span> : null}
                {x.owner ? <span>· {x.owner}</span> : null}
                {x.dueDate ? <span>· due {formatWhen(x.dueDate).split(",")[0]}</span> : null}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted">None open.</p>
      )}
    </div>
  );
}

export default async function PortalDashboardPage() {
  const user = await requireUser();
  const stored = await loadSnapshot();
  const snapshot = stored ? scopeSnapshot(stored, user.role === "owner" ? undefined : user.projects) : null;
  // eslint-disable-next-line react-hooks/purity -- server component, rendered per request
  const now = Date.now();

  return (
    <Container className="app-shell py-10 sm:py-14">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-gold-ink">Private · read only</p>
          <h1 className="mt-2 text-3xl font-semibold text-foreground">PM dashboard</h1>
          <p className="mt-1 text-sm text-muted">
            {snapshot ? (
              <>Updated {formatWhen(snapshot.generatedAt)} IST ({ago(snapshot.generatedAt, now)}) from Relay.</>
            ) : (
              <>No data yet.</>
            )}
          </p>
        </div>
        <form action={logout} className="flex items-center gap-3">
          <span className="text-sm text-muted">Signed in as {user.name}</span>
          <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-ring">
            Sign out
          </button>
        </form>
      </div>

      {!snapshot ? (
        <div role="status" className="mt-8 rounded-2xl border border-border bg-surface-elevated p-8 text-center text-sm text-muted">
          Relay hasn&apos;t sent a snapshot yet. Run <code className="font-mono text-foreground">npm run snapshot:push</code> in your Relay folder, or
          start Relay with the site snapshot settings in its <code className="font-mono text-foreground">.env</code>.
        </div>
      ) : (
        <>
          {now - Date.parse(snapshot.generatedAt) > STALE_AFTER_MINUTES * 60_000 ? (
            <p role="status" className="mt-6 rounded-xl border border-burgundy/30 bg-burgundy/5 p-3 text-sm text-burgundy dark:text-gold-light">
              This data is more than {STALE_AFTER_MINUTES} minutes old. Relay may not be running on your machine.
            </p>
          ) : null}
          {snapshot.warnings.length ? (
            <ul className="mt-6 space-y-1 rounded-xl border border-border bg-surface p-3 text-sm text-muted">
              {snapshot.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}

          <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Open Jira tickets" value={snapshot.tickets.length} note={`${snapshot.tickets.filter((t) => t.statusCategory === "in_progress").length} in progress`} />
            <Stat label="PRs awaiting review" value={snapshot.pullRequests.length} note={`${snapshot.pullRequests.filter((p) => p.requestedFromMe).length} need your review`} />
            <Stat label="Open RAID items" value={snapshot.raid.length} note={`${snapshot.raid.filter((x) => x.type === "risk").length} open risk${snapshot.raid.filter((x) => x.type === "risk").length === 1 ? "" : "s"}`} />
            <Stat
              label="High priority"
              value={[...snapshot.tickets, ...snapshot.raid].filter((x) => HIGH.test(x.priority)).length}
              note="Tickets and RAID items"
            />
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <Panel id="tickets" title="Open Jira tickets" count={snapshot.tickets.length}>
              {snapshot.tickets.length ? (
                <ul className="divide-y divide-border">{snapshot.tickets.map((t) => <TicketRow key={t.key} t={t} now={now} />)}</ul>
              ) : (
                <Empty>No open tickets.</Empty>
              )}
            </Panel>
            <Panel id="prs" title="PRs awaiting review" count={snapshot.pullRequests.length}>
              {snapshot.pullRequests.length ? (
                <ul className="divide-y divide-border">{snapshot.pullRequests.map((p) => <PrRow key={p.url} p={p} now={now} />)}</ul>
              ) : (
                <Empty>Nothing waiting for review.</Empty>
              )}
            </Panel>
          </div>

          <div className="mt-6">
            <Panel id="raid" title="RAID log" count={snapshot.raid.length}>
              <div className="grid md:grid-cols-4">
                {RAID_ORDER.map(({ type, label }) => (
                  <RaidColumn key={type} label={label} items={snapshot.raid.filter((x) => x.type === type)} />
                ))}
              </div>
            </Panel>
          </div>
        </>
      )}
    </Container>
  );
}
