import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * The PM snapshot that the local Relay app pushes. It is a strict, small, read-only summary:
 * titles, keys, statuses and links. No descriptions, comments, Slack messages or credentials.
 * Anything outside this shape is dropped by `parseSnapshot`, so even a misbehaving sender cannot
 * use the endpoint to store arbitrary data.
 */
export const SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_SNAPSHOT_BYTES = 256 * 1024;
const MAX_ITEMS = 200;

export type Ticket = {
  key: string;
  title: string;
  status: string;
  statusCategory: "todo" | "in_progress" | "done" | "unknown";
  priority: string;
  type: string;
  project: string;
  assignee: string;
  updatedAt: string;
  url: string;
};

export type PullRequest = {
  repo: string;
  number: number;
  title: string;
  author: string;
  draft: boolean;
  requestedFromMe: boolean;
  createdAt: string;
  updatedAt: string;
  url: string;
};

export type RaidType = "risk" | "assumption" | "issue" | "dependency";

export type RaidItem = {
  key: string;
  type: RaidType;
  title: string;
  status: string;
  priority: string;
  owner: string;
  project: string;
  dueDate: string | null;
  updatedAt: string;
  url: string;
};

export type Snapshot = {
  schemaVersion: number;
  generatedAt: string;
  source: { app: string; github: string; jira: string };
  tickets: Ticket[];
  pullRequests: PullRequest[];
  raid: RaidItem[];
  warnings: string[];
};

export type StoredSnapshot = Snapshot & { receivedAt: string };

// ------------------------------------------------------------------ validation

class Invalid extends Error {}

function obj(v: unknown, at: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Invalid(`${at} must be an object`);
  return v as Record<string, unknown>;
}

function text(r: Record<string, unknown>, k: string, at: string, max = 300, required = true): string {
  const v = r[k];
  if (v === undefined || v === null || v === "") {
    if (required) throw new Invalid(`${at}.${k} is required`);
    return "";
  }
  if (typeof v !== "string") throw new Invalid(`${at}.${k} must be a string`);
  // Strip control characters; React escapes the rest when rendering.
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function date(r: Record<string, unknown>, k: string, at: string, nullable = false): string | null {
  const v = r[k];
  if ((v === null || v === undefined || v === "") && nullable) return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw new Invalid(`${at}.${k} must be a date`);
  return new Date(v).toISOString();
}

const ALLOWED_LINK_HOSTS = [/^github\.com$/, /^[a-z0-9-]+\.atlassian\.net$/];

function link(r: Record<string, unknown>, k: string, at: string): string {
  const v = text(r, k, at, 500);
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Invalid(`${at}.${k} must be a URL`);
  }
  if (u.protocol !== "https:" || !ALLOWED_LINK_HOSTS.some((h) => h.test(u.hostname)) || u.username || u.password)
    throw new Invalid(`${at}.${k} must be an https link to github.com or *.atlassian.net`);
  return u.toString();
}

function list<T>(v: unknown, at: string, each: (r: Record<string, unknown>, at: string) => T): T[] {
  if (!Array.isArray(v)) throw new Invalid(`${at} must be an array`);
  if (v.length > MAX_ITEMS) throw new Invalid(`${at} has more than ${MAX_ITEMS} items`);
  return v.map((item, i) => each(obj(item, `${at}[${i}]`), `${at}[${i}]`));
}

const STATUS_CATEGORIES = ["todo", "in_progress", "done", "unknown"] as const;
const RAID_TYPES: RaidType[] = ["risk", "assumption", "issue", "dependency"];

export type ParseResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string };

export function parseSnapshot(input: unknown): ParseResult {
  try {
    const r = obj(input, "snapshot");
    if (r.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) throw new Invalid(`schemaVersion must be ${SNAPSHOT_SCHEMA_VERSION}`);
    const src = obj(r.source, "source");
    const snapshot: Snapshot = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      generatedAt: date(r, "generatedAt", "snapshot")!,
      source: {
        app: text(src, "app", "source", 40),
        github: text(src, "github", "source", 40, false),
        jira: text(src, "jira", "source", 40, false),
      },
      tickets: list(r.tickets, "tickets", (t, at) => {
        const cat = text(t, "statusCategory", at, 20, false);
        return {
          key: text(t, "key", at, 40),
          title: text(t, "title", at),
          status: text(t, "status", at, 60, false),
          statusCategory: (STATUS_CATEGORIES as readonly string[]).includes(cat) ? (cat as Ticket["statusCategory"]) : "unknown",
          priority: text(t, "priority", at, 40, false),
          type: text(t, "type", at, 40, false),
          project: text(t, "project", at, 60, false),
          assignee: text(t, "assignee", at, 80, false),
          updatedAt: date(t, "updatedAt", at)!,
          url: link(t, "url", at),
        };
      }),
      pullRequests: list(r.pullRequests, "pullRequests", (p, at) => {
        const number = p.number;
        if (!Number.isInteger(number) || (number as number) < 1) throw new Invalid(`${at}.number must be a positive integer`);
        return {
          repo: text(p, "repo", at, 120),
          number: number as number,
          title: text(p, "title", at),
          author: text(p, "author", at, 80, false),
          draft: p.draft === true,
          requestedFromMe: p.requestedFromMe === true,
          createdAt: date(p, "createdAt", at)!,
          updatedAt: date(p, "updatedAt", at)!,
          url: link(p, "url", at),
        };
      }),
      raid: list(r.raid, "raid", (x, at) => {
        const type = text(x, "type", at, 20) as RaidType;
        if (!RAID_TYPES.includes(type)) throw new Invalid(`${at}.type must be one of ${RAID_TYPES.join(", ")}`);
        return {
          key: text(x, "key", at, 40),
          type,
          title: text(x, "title", at),
          status: text(x, "status", at, 60, false),
          priority: text(x, "priority", at, 40, false),
          owner: text(x, "owner", at, 80, false),
          project: text(x, "project", at, 60, false),
          dueDate: date(x, "dueDate", at, true),
          updatedAt: date(x, "updatedAt", at)!,
          url: link(x, "url", at),
        };
      }),
      warnings: Array.isArray(r.warnings)
        ? r.warnings.filter((w): w is string => typeof w === "string").slice(0, 10).map((w) => w.slice(0, 300))
        : [],
    };
    return { ok: true, snapshot };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message };
    throw err;
  }
}

// ------------------------------------------------------------------ storage

/**
 * Production: Upstash Redis over its REST API (the same store the site's rate limiter can use;
 * Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN). Local development: a JSON
 * file under .portal-data/ (git-ignored). Vercel's filesystem is read-only, so production needs Redis.
 */
const KEY = "portal:pm-snapshot:v1";

function redisEnv() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

function localFile() {
  return path.join(process.cwd(), ".portal-data", "snapshot.json");
}

export function snapshotStoreKind(): "redis" | "file" | "none" {
  if (redisEnv()) return "redis";
  return process.env.VERCEL ? "none" : "file";
}

async function redis(command: unknown[]): Promise<unknown> {
  const env = redisEnv()!;
  const res = await fetch(env.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Snapshot store request failed (${res.status})`);
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (body.error) throw new Error("Snapshot store returned an error");
  return body.result;
}

export async function saveSnapshot(s: StoredSnapshot): Promise<void> {
  const kind = snapshotStoreKind();
  const json = JSON.stringify(s);
  if (kind === "redis") {
    // Expire after 14 days so a forgotten integration does not leave stale data around forever.
    await redis(["SET", KEY, json, "EX", 14 * 86_400]);
  } else if (kind === "file") {
    await fs.mkdir(path.dirname(localFile()), { recursive: true });
    await fs.writeFile(localFile(), json, { mode: 0o600 });
  } else {
    throw new Error("No snapshot store configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.");
  }
}

export async function loadSnapshot(): Promise<StoredSnapshot | null> {
  const kind = snapshotStoreKind();
  try {
    if (kind === "redis") {
      const raw = await redis(["GET", KEY]);
      return typeof raw === "string" ? (JSON.parse(raw) as StoredSnapshot) : null;
    }
    if (kind === "file") return JSON.parse(await fs.readFile(localFile(), "utf8")) as StoredSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") console.error("Could not load PM snapshot:", err instanceof Error ? err.message : err);
  }
  return null;
}

/** What a user is allowed to see: the owner sees everything, a client only their listed projects/repos. */
export function scopeSnapshot(s: StoredSnapshot, projects: string[] | undefined): StoredSnapshot {
  if (!projects) return s;
  const allowed = new Set(projects.map((p) => p.toLowerCase()));
  const jiraKey = (key: string) => key.split("-")[0].toLowerCase();
  return {
    ...s,
    tickets: s.tickets.filter((t) => allowed.has(jiraKey(t.key))),
    raid: s.raid.filter((x) => allowed.has(jiraKey(x.key))),
    pullRequests: s.pullRequests.filter((p) => allowed.has(p.repo.toLowerCase())),
    warnings: [],
  };
}
