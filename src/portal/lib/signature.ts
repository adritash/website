import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The agent (Relay) signs each push with HMAC-SHA256 over `${timestamp}.${body}` using its workspace's
 * ingest secret, which lives only in the agent's .env and in Vercel. The secret itself is never sent, and the
 * timestamp window stops an intercepted request from being replayed later.
 */
export const MAX_CLOCK_SKEW_SECONDS = 300;

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

export function verifyIngestSignature(
  body: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  secret: string,
  nowMs = Date.now()
): SignatureCheck {
  if (secret.length < 32) return { ok: false, reason: "ingest not configured" };
  if (!timestampHeader || !/^\d{9,12}$/.test(timestampHeader)) return { ok: false, reason: "missing timestamp" };
  if (Math.abs(nowMs / 1000 - Number(timestampHeader)) > MAX_CLOCK_SKEW_SECONDS) return { ok: false, reason: "timestamp outside window" };
  const m = /^sha256=([a-f0-9]{64})$/.exec(signatureHeader ?? "");
  if (!m) return { ok: false, reason: "missing signature" };
  const expected = createHmac("sha256", secret).update(`${timestampHeader}.${body}`).digest();
  const given = Buffer.from(m[1], "hex");
  return timingSafeEqual(expected, given) ? { ok: true } : { ok: false, reason: "bad signature" };
}
