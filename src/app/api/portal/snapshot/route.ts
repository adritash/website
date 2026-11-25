import { NextResponse } from "next/server";
import { applyRateLimit } from "@/lib/rate-limit";
import { verifyIngestSignature } from "@/lib/portal/signature";
import { loadSnapshot, MAX_SNAPSHOT_BYTES, parseSnapshot, saveSnapshot } from "@/lib/portal/snapshot";

/**
 * Write-only endpoint for the local Relay app. There is deliberately no GET: the dashboard reads the
 * snapshot server-side, so the data is only ever rendered for a signed-in user.
 */
const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = await applyRateLimit({ key: `portal-ingest:${ip}`, limit: 30, windowMs: 10 * 60 * 1000 });
  if (!limit.allowed) return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSeconds) } });

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_SNAPSHOT_BYTES) return reply(413, { ok: false, error: "Snapshot too large" });
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_SNAPSHOT_BYTES) return reply(413, { ok: false, error: "Snapshot too large" });

  const sig = verifyIngestSignature(
    body,
    request.headers.get("x-portal-timestamp"),
    request.headers.get("x-portal-signature"),
    process.env.PORTAL_INGEST_SECRET ?? ""
  );
  // One generic message for every signature failure; the reason only goes to the server log.
  if (!sig.ok) {
    console.warn(`portal ingest rejected: ${sig.reason}`);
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

  const current = await loadSnapshot();
  if (current && Date.parse(current.generatedAt) > Date.parse(parsed.snapshot.generatedAt)) {
    return reply(409, { ok: false, error: "A newer snapshot is already stored" });
  }

  try {
    await saveSnapshot({ ...parsed.snapshot, receivedAt: new Date().toISOString() });
  } catch (err) {
    console.error("portal ingest could not store snapshot:", err instanceof Error ? err.message : err);
    return reply(503, { ok: false, error: "Snapshot store unavailable" });
  }
  const s = parsed.snapshot;
  return reply(200, { ok: true, counts: { tickets: s.tickets.length, pullRequests: s.pullRequests.length, raid: s.raid.length } });
}
