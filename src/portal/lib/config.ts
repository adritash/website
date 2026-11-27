import "server-only";
import type { Thresholds } from "./types";

/**
 * Platform configuration, all from environment variables (Vercel → Settings → Environment Variables,
 * marked Sensitive; never committed). Customer data lives in the store, keyed by workspace.
 *
 * PORTAL_WORKSPACES  JSON array of workspaces, one per customer company:
 *   [{ "id": "adritash", "name": "Adritash", "ingestSecret": "<32+ chars>",
 *      "aliases": { "draj21": "Raj", "Dwaipayan Rajguru": "Raj" }, "thresholds": { "reviewAmberDays": 2 },
 *      "timeZone": "Asia/Kolkata" }]
 *   Optional while there is one workspace: it defaults to id "adritash" using PORTAL_INGEST_SECRET.
 *
 * PORTAL_USERS  JSON array of accounts (from `npm run portal:add-user`):
 *   [{ "id": "raj", "email": "…", "name": "Raj", "passwordHash": "scrypt:…", "totpSecret": "…",
 *      "sessionVersion": 1, "platformAdmin": true,
 *      "memberships": [{ "workspace": "adritash", "role": "owner" },
 *                      { "workspace": "acme", "role": "viewer", "projects": ["ACME", "acme/api"] }] }]
 *   A user without memberships belongs to the default workspace as owner (older entries keep working).
 *
 * Either variable may also be the same JSON base64url-encoded, which avoids quoting trouble in .env files.
 */
export type WorkspaceRole = "owner" | "viewer";

export type Workspace = {
  id: string;
  name: string;
  ingestSecret: string;
  aliases: Record<string, string>;
  thresholds: Partial<Thresholds>;
  /** IANA time zone for dates on the dashboard. */
  timeZone: string;
};

export type Membership = {
  workspace: string;
  role: WorkspaceRole;
  /** Viewers can be limited to Jira project keys and/or GitHub owner/repo names. Omitted = everything. */
  projects?: string[];
};

export type PortalUser = {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  /** Base32 TOTP secret. When present, sign-in also needs a 6-digit authenticator code. */
  totpSecret?: string;
  /** Bump to sign this user out everywhere. */
  sessionVersion: number;
  platformAdmin: boolean;
  memberships: Membership[];
};

export const DEFAULT_WORKSPACE_ID = "adritash";
const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

function decode(raw: string): unknown {
  const text = raw.trim().startsWith("[") ? raw : Buffer.from(raw.trim(), "base64url").toString("utf8");
  return JSON.parse(text);
}

const str = (r: Record<string, unknown>, k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && p.trim() !== "").map((p) => p.trim()) : undefined);

function parseWorkspaces(raw: string): Workspace[] {
  if (!raw.trim()) {
    return [{ id: DEFAULT_WORKSPACE_ID, name: "Adritash", ingestSecret: process.env.PORTAL_INGEST_SECRET ?? "", aliases: {}, thresholds: {}, timeZone: "Asia/Kolkata" }];
  }
  const data = decode(raw);
  if (!Array.isArray(data) || !data.length) throw new Error("PORTAL_WORKSPACES must be a non-empty JSON array");
  const seen = new Set<string>();
  return data.map((w, i) => {
    const r = w as Record<string, unknown>;
    const id = str(r, "id");
    if (!ID.test(id)) throw new Error(`PORTAL_WORKSPACES[${i}].id must be 2-40 lowercase letters, digits or dashes`);
    if (seen.has(id)) throw new Error(`PORTAL_WORKSPACES has "${id}" twice`);
    seen.add(id);
    const aliases: Record<string, string> = {};
    if (r.aliases && typeof r.aliases === "object") {
      for (const [k, v] of Object.entries(r.aliases as Record<string, unknown>)) if (typeof v === "string") aliases[k] = v;
    }
    const thresholds: Partial<Thresholds> = {};
    if (r.thresholds && typeof r.thresholds === "object") {
      for (const [k, v] of Object.entries(r.thresholds as Record<string, unknown>)) {
        if (typeof v === "number" && v >= 0 && v < 366) (thresholds as Record<string, number>)[k] = v;
      }
    }
    let timeZone = str(r, "timeZone") || "Asia/Kolkata";
    try {
      new Intl.DateTimeFormat("en", { timeZone });
    } catch {
      throw new Error(`PORTAL_WORKSPACES[${i}].timeZone "${timeZone}" is not a valid time zone`);
    }
    timeZone = timeZone.trim();
    return { id, name: str(r, "name") || id, ingestSecret: str(r, "ingestSecret"), aliases, thresholds, timeZone };
  });
}

function parseUsers(raw: string, workspaces: Workspace[]): PortalUser[] {
  const data = decode(raw);
  if (!Array.isArray(data)) throw new Error("PORTAL_USERS must be a JSON array");
  const wsIds = new Set(workspaces.map((w) => w.id));
  return data.map((u, i) => {
    const r = u as Record<string, unknown>;
    const email = str(r, "email").toLowerCase();
    const passwordHash = str(r, "passwordHash");
    if (!email || !passwordHash.startsWith("scrypt:")) throw new Error(`PORTAL_USERS[${i}] needs email and a scrypt passwordHash`);
    let memberships: Membership[];
    if (Array.isArray(r.memberships)) {
      memberships = r.memberships.map((m, j) => {
        const mr = m as Record<string, unknown>;
        const workspace = str(mr, "workspace");
        if (!wsIds.has(workspace)) throw new Error(`PORTAL_USERS[${i}].memberships[${j}] names unknown workspace "${workspace}"`);
        return { workspace, role: mr.role === "owner" ? "owner" : "viewer", projects: strings(mr.projects) };
      });
    } else {
      // Older single-workspace entries: role "client" with projects becomes a scoped viewer.
      const client = r.role === "client";
      memberships = [{ workspace: workspaces[0].id, role: client ? "viewer" : "owner", projects: client ? strings(r.projects) : undefined }];
    }
    return {
      id: str(r, "id") || email,
      email,
      name: str(r, "name") || email,
      passwordHash,
      totpSecret: str(r, "totpSecret") || undefined,
      sessionVersion: Number.isInteger(r.sessionVersion) ? (r.sessionVersion as number) : 1,
      platformAdmin: r.platformAdmin === true,
      memberships,
    };
  });
}

type Loaded = { key: string; workspaces: Workspace[]; users: PortalUser[] };
let cache: Loaded | null = null;

function load(): Loaded {
  const key = `${process.env.PORTAL_WORKSPACES ?? ""}\u0000${process.env.PORTAL_USERS ?? ""}\u0000${process.env.PORTAL_INGEST_SECRET ?? ""}`;
  if (cache?.key === key) return cache;
  try {
    const workspaces = parseWorkspaces(process.env.PORTAL_WORKSPACES ?? "");
    const users = (process.env.PORTAL_USERS ?? "").trim() ? parseUsers(process.env.PORTAL_USERS ?? "", workspaces) : [];
    cache = { key, workspaces, users };
  } catch (err) {
    // Never log the values: they hold password hashes and secrets.
    console.error("Portal configuration is invalid:", err instanceof Error ? err.message : "parse error");
    cache = { key, workspaces: [], users: [] };
  }
  return cache;
}

export const getWorkspaces = () => load().workspaces;
export const getWorkspace = (id: string) => load().workspaces.find((w) => w.id === id);
export const getUsers = () => load().users;
export const findUserByEmail = (email: string) => load().users.find((u) => u.email === email.trim().toLowerCase());
export const findUserById = (id: string) => load().users.find((u) => u.id === id);

export function membershipFor(user: PortalUser, workspaceId: string): Membership | undefined {
  return user.memberships.find((m) => m.workspace === workspaceId);
}

export function portalConfigured(): boolean {
  return getUsers().length > 0 && (process.env.PORTAL_SESSION_SECRET ?? "").length >= 32;
}
