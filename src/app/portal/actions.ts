"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { findUserByEmail, membershipFor, portalConfigured } from "@/portal/lib/config";
import { DUMMY_HASH, verifyPassword } from "@/portal/lib/password";
import { createSession, destroySession, requireContext } from "@/portal/lib/session";
import { rateLimit } from "@/portal/lib/store";
import { verifyTotp } from "@/portal/lib/totp";

export type LoginState = { error: string | null };

const WINDOW_MS = 15 * 60 * 1000;

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!portalConfigured()) return { error: "Sign-in is not set up on this site yet." };

  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  const password = String(form.get("password") ?? "").slice(0, 200);
  const code = String(form.get("code") ?? "").slice(0, 10);
  if (!email || !password) return { error: "Enter your email and password." };

  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const [byIp, byEmail] = await Promise.all([rateLimit(`login-ip:${ip}`, 10, WINDOW_MS), rateLimit(`login-email:${email}`, 5, WINDOW_MS)]);
  if (!byIp.allowed || !byEmail.allowed) {
    const mins = Math.ceil(Math.max(byIp.retryAfterSeconds, byEmail.retryAfterSeconds) / 60);
    return { error: `Too many attempts. Try again in about ${mins} minute${mins === 1 ? "" : "s"}.` };
  }

  const user = findUserByEmail(email);
  // Always run the hash, even for unknown emails, so response time does not reveal who has an account.
  const passwordOk = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  const codeOk = user?.totpSecret ? verifyTotp(user.totpSecret, code) : true;
  if (!user || !passwordOk || !codeOk || !user.memberships.length) {
    return { error: "Those details didn't match. Check your email, password and authenticator code." };
  }

  await createSession(user, user.memberships[0].workspace);
  redirect("/portal");
}

export async function switchWorkspace(form: FormData) {
  const { user } = await requireContext();
  const target = String(form.get("workspace") ?? "");
  if (membershipFor(user, target)) await createSession(user, target);
  redirect("/portal");
}

export async function logout() {
  await destroySession();
  redirect("/portal/login");
}
