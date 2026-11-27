import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { findUserById, getWorkspace, membershipFor, type Membership, type PortalUser, type Workspace } from "./config";

/**
 * Stateless signed session: base64url(JSON payload) + "." + HMAC-SHA256(PORTAL_SESSION_SECRET).
 * HttpOnly, Secure, SameSite=Lax and (in production) __Host- prefixed. The payload carries the user
 * and the workspace they are looking at; membership is re-checked against config on every request,
 * so removing someone from a workspace takes effect immediately.
 * Rotating PORTAL_SESSION_SECRET signs everyone out; bumping a user's sessionVersion signs out one user.
 */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export function sessionCookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-adritash-portal" : "adritash-portal";
}

type Payload = { sub: string; sv: number; ws: string; iat: number; exp: number };

export type PortalContext = { user: PortalUser; workspace: Workspace; membership: Membership };

function secret(): Buffer {
  const s = process.env.PORTAL_SESSION_SECRET ?? "";
  if (s.length < 32) throw new Error("PORTAL_SESSION_SECRET must be at least 32 characters");
  return Buffer.from(s);
}

const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");

export function encodeSession(user: PortalUser, workspaceId: string, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const payload: Payload = { sub: user.id, sv: user.sessionVersion, ws: workspaceId, iat, exp: iat + SESSION_TTL_SECONDS };
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

export function decodeSession(token: string | undefined, nowMs = Date.now()): PortalContext | null {
  if (!token || token.length > 1024) return null;
  const [data, mac] = token.split(".");
  if (!data || !mac) return null;
  let expected: string;
  try {
    expected = sign(data);
  } catch {
    return null;
  }
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let p: Payload;
  try {
    p = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof p.exp !== "number" || p.exp * 1000 <= nowMs || typeof p.ws !== "string") return null;
  const user = findUserById(p.sub);
  if (!user || user.sessionVersion !== p.sv) return null;
  const membership = membershipFor(user, p.ws);
  const workspace = getWorkspace(p.ws);
  if (!membership || !workspace) return null;
  return { user, workspace, membership };
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

export async function createSession(user: PortalUser, workspaceId: string) {
  (await cookies()).set(sessionCookieName(), encodeSession(user, workspaceId), cookieOptions(SESSION_TTL_SECONDS));
}

export async function destroySession() {
  // Overwrite with the same attributes: browsers ignore a __Host- cookie deletion that lacks Secure.
  (await cookies()).set(sessionCookieName(), "", cookieOptions(0));
}

export async function getContext(): Promise<PortalContext | null> {
  return decodeSession((await cookies()).get(sessionCookieName())?.value);
}

/** Use at the top of every protected page and server action. */
export async function requireContext(): Promise<PortalContext> {
  const ctx = await getContext();
  if (!ctx) redirect("/portal/login");
  return ctx;
}
