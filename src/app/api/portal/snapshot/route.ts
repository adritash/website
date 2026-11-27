import { NextResponse } from "next/server";
import { getWorkspace, getWorkspaces } from "@/portal/lib/config";
import { verifyIngestSignature } from "@/portal/lib/signature";
import { loadSnapshot, MAX_SNAPSHOT_BYTES, parseSnapshot, saveSnapshot } from "@/portal/lib/snapshot";
import { rateLimit } from "@/portal/lib/store";

/**
 * Write-only endpoint for a workspace's agent (Relay). There is deliberately no GET: dashboards read
 * the snapshot server-side, so data is only ever rendered for a signed-in member of that workspace.
 * The agent names its workspace in X-Portal-Workspace (optional while only one workspace exists) and
 * signs with that workspace's own secret, so a leaked secret exposes one customer only.
 */
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

function reply(status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...extra } });
}

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = await rateLimit(`ingest:${ip}`, 30, 10 * 60 * 1000);
  if (!limit.allowed) return reply(429, { ok: false, error: "Too many requests" }, { "Retry-After": String(limit.retryAfterSeconds) });

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_SNAPSHOT_BYTES) return reply(413, { ok: false, error: "Snapshot too large" });
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_SNAPSHOT_BYTES) return reply(413, { ok: false, error: "Snapshot too large" });

  const named = request.headers.get("x-portal-workspace")?.trim();
  const all = getWorkspaces();
  const workspace = named ? getWorkspace(named) : all.length === 1 ? all[0] : undefined;
  const sig = verifyIngestSignature(
    body,
    request.headers.get("x-portal-timestamp"),
    request.headers.get("x-portal-signature"),
    workspace?.ingestSecret ?? ""
  );
  // One generic answer for an unknown workspace and every signature failure; details only in the log.
  if (!workspace || !sig.ok) {
    console.warn(`portal ingest rejected: ${!workspace ? "unknown or missing workspace" : sig.ok ? "" : sig.reason}`);
    return reply(401, { ok: false, error: "Unauthorized" });
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return reply(400, { ok: false, error: "Body must be JSON" });
  }
  const parsed = parseSnapshot(json);
  if (!parsed.ok) return reply(400, { ok: false, error: parsed.error });
  const s = parsed.snapshot;

  const current = await loadSnapshot(workspace.id);
  if (current && Date.parse(current.generatedAt) > Date.parse(s.generatedAt)) {
    return reply(409, { ok: false, error: "A newer snapshot is already stored" });
  }

  try {
    await saveSnapshot(workspace.id, { ...s, receivedAt: new Date().toISOString() }, {
      now: Date.parse(s.generatedAt),
      aliases: workspace.aliases,
      thresholds: workspace.thresholds,
    });
  } catch (err) {
    console.error("portal ingest could not store snapshot:", err instanceof Error ? err.message : err);
    return reply(503, { ok: false, error: "Snapshot store unavailable" });
  }
  return reply(200, { ok: true, workspace: workspace.id, counts: { tickets: s.tickets.length, pullRequests: s.pullRequests.length, raid: s.raid.length } });
}
