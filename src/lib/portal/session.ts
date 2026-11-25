import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { findUserById, type PortalUser } from "./users";

/**
 * Stateless signed session: base64url(JSON payload) + "." + HMAC-SHA256(PORTAL_SESSION_SECRET).
 * The cookie is HttpOnly, Secure, SameSite=Lax and (in production) __Host- prefixed, so scripts
 * cannot read it and it is only ever sent to this exact host. Rotating PORTAL_SESSION_SECRET signs
 * everyone out; bumping a user's sessionVersion signs out just that user.
 */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export function sessionCookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-adritash-portal" : "adritash-portal";
}

type Payload = { sub: string; sv: number; iat: number; exp: number };

function secret(): Buffer {
  const s = process.env.PORTAL_SESSION_SECRET ?? "";
  if (s.length < 32) throw new Error("PORTAL_SESSION_SECRET must be at least 32 characters");
  return Buffer.from(s);
}

function sign(data: string) {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

export function encodeSession(user: PortalUser, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const payload: Payload = { sub: user.id, sv: user.sessionVersion, iat, exp: iat + SESSION_TTL_SECONDS };
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

export function decodeSession(token: string | undefined, nowMs = Date.now()): PortalUser | null {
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
  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload.exp !== "number" || payload.exp * 1000 <= nowMs) return null;
  const user = findUserById(payload.sub);
  if (!user || user.sessionVersion !== payload.sv) return null;
  return user;
}

export async function createSession(user: PortalUser) {
  const jar = await cookies();
  jar.set(sessionCookieName(), encodeSession(user), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function destroySession() {
  const jar = await cookies();
  // Overwrite with the same attributes: browsers ignore a __Host- cookie deletion that lacks Secure.
  jar.set(sessionCookieName(), "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<PortalUser | null> {
  const jar = await cookies();
  return decodeSession(jar.get(sessionCookieName())?.value);
}

/** Use at the top of every protected page and server action. */
export async function requireUser(): Promise<PortalUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/portal/login");
  return user;
}
