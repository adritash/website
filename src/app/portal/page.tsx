import { Dashboard } from "@/portal/components/Dashboard";
import { getWorkspace } from "@/portal/lib/config";
import { summarize } from "@/portal/lib/explain";
import { requireContext } from "@/portal/lib/session";
import { loadSnapshot, loadWeekAgoDigest, scopeSnapshot } from "@/portal/lib/snapshot";
import { logout, switchWorkspace } from "./actions";

export const metadata = { title: "PM dashboard" };

const STALE_AFTER_MINUTES = 60;

export default async function PortalDashboardPage() {
  const { user, workspace, membership } = await requireContext();
  // Request time is the point of this server-rendered page.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const stored = await loadSnapshot(workspace.id);
  const snapshot = stored ? scopeSnapshot(stored, membership.role === "owner" ? undefined : membership.projects) : null;
  const opts = { now, aliases: workspace.aliases, thresholds: workspace.thresholds };
  const summary = snapshot ? summarize(snapshot, opts) : null;
  const weekAgo = snapshot ? await loadWeekAgoDigest(workspace.id, now) : null;
  const isOwner = membership.role === "owner";
  const minutesOld = snapshot ? Math.round((now - Date.parse(snapshot.generatedAt)) / 60_000) : 0;
  const updated = snapshot
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: workspace.timeZone, timeZoneName: "short" }).format(
        new Date(snapshot.generatedAt)
      )
    : "";
  const others = user.memberships.filter((m) => m.workspace !== workspace.id).map((m) => getWorkspace(m.workspace)).filter((w) => w !== undefined);

  return (
    <div className="app-shell mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-gold-ink">{workspace.name} · private · read only</p>
          <h1 className="mt-2 text-3xl font-semibold text-foreground">Project status</h1>
          <p className="mt-1 text-sm text-muted">
            {snapshot ? `Updated ${updated} (${minutesOld < 1 ? "just now" : minutesOld < 60 ? `${minutesOld} min ago` : `${Math.round(minutesOld / 60)} h ago`}).` : "No data yet."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {others.length ? (
            <form action={switchWorkspace} className="flex items-center gap-2">
              <label className="text-sm text-muted" htmlFor="ws">
                Workspace
              </label>
              <select id="ws" name="workspace" defaultValue={workspace.id} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground">
                <option value={workspace.id}>{workspace.name}</option>
                {others.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:border-ring">
                Switch workspace
              </button>
            </form>
          ) : null}
          <form action={logout} className="flex items-center gap-3">
            <span className="text-sm text-muted">Signed in as {user.name}</span>
            <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-ring">
              Sign out
            </button>
          </form>
        </div>
      </div>

      {snapshot && minutesOld > STALE_AFTER_MINUTES ? (
        <p role="status" className="mt-6 rounded-xl border border-amber-700/30 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          This information is more than an hour old, so recent changes may be missing. {isOwner ? "Check that Relay is running." : ""}
        </p>
      ) : null}
      {isOwner && snapshot?.warnings.length ? (
        <ul className="mt-6 space-y-1 rounded-xl border border-border bg-surface p-3 text-sm text-muted">
          {snapshot.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}

      <div className="mt-8">
        {summary ? (
          <Dashboard summary={summary} weekAgo={weekAgo} isOwner={isOwner} />
        ) : (
          <div role="status" className="rounded-2xl border border-border bg-surface-elevated p-8 text-center text-sm text-muted">
            {isOwner ? (
              <>
                No data has arrived yet. Run <code className="font-mono text-foreground">npm run snapshot:push</code> in your Relay folder, or start Relay with the site
                snapshot settings in its <code className="font-mono text-foreground">.env</code>.
              </>
            ) : (
              <>Your workspace is being set up. Data will appear here shortly.</>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
