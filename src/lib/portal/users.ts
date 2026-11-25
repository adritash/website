import "server-only";

/**
 * Portal accounts come from the PORTAL_USERS environment variable (set in Vercel, never committed):
 * a JSON array, or the same JSON base64url-encoded. Create entries with `npm run portal:add-user`.
 *
 * Today only the owner signs in. A later client account is one more entry with role "client" and a
 * `projects` list, which limits what the dashboard shows them to those Jira project keys / GitHub repos.
 */
export type PortalRole = "owner" | "client";

export type PortalUser = {
  id: string;
  email: string;
  name: string;
  role: PortalRole;
  passwordHash: string;
  /** Base32 TOTP secret. When present, sign-in also needs a 6-digit authenticator code. */
  totpSecret?: string;
  /** Bump to sign this user out everywhere. */
  sessionVersion: number;
  /** Jira project keys and/or GitHub owner/repo names this user may see. Omitted = everything (owner only). */
  projects?: string[];
};

let cache: { raw: string; users: PortalUser[] } | null = null;

function parse(raw: string): PortalUser[] {
  const text = raw.trim().startsWith("[") ? raw : Buffer.from(raw.trim(), "base64url").toString("utf8");
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error("PORTAL_USERS must be a JSON array");
  return data.map((u, i) => {
    const r = u as Record<string, unknown>;
    const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
    const email = str("email").toLowerCase();
    const passwordHash = str("passwordHash");
    if (!email || !passwordHash.startsWith("scrypt:")) throw new Error(`PORTAL_USERS[${i}] needs email and a scrypt passwordHash`);
    const role: PortalRole = r.role === "client" ? "client" : "owner";
    const projects = Array.isArray(r.projects) ? r.projects.filter((p): p is string => typeof p === "string") : undefined;
    if (role === "client" && !projects?.length) throw new Error(`PORTAL_USERS[${i}] is a client and must list projects`);
    return {
      id: str("id") || email,
      email,
      name: str("name") || email,
      role,
      passwordHash,
      totpSecret: str("totpSecret") || undefined,
      sessionVersion: Number.isInteger(r.sessionVersion) ? (r.sessionVersion as number) : 1,
      projects,
    };
  });
}

export function getUsers(): PortalUser[] {
  const raw = process.env.PORTAL_USERS ?? "";
  if (!raw.trim()) return [];
  if (cache?.raw === raw) return cache.users;
  try {
    const users = parse(raw);
    cache = { raw, users };
    return users;
  } catch (err) {
    // Never log the value itself: it holds password hashes and TOTP secrets.
    console.error("PORTAL_USERS is invalid:", err instanceof Error ? err.message : "parse error");
    return [];
  }
}

export function findUserByEmail(email: string): PortalUser | undefined {
  const e = email.trim().toLowerCase();
  return getUsers().find((u) => u.email === e);
}

export function findUserById(id: string): PortalUser | undefined {
  return getUsers().find((u) => u.id === id);
}

export function portalConfigured(): boolean {
  return getUsers().length > 0 && (process.env.PORTAL_SESSION_SECRET ?? "").length >= 32;
}
