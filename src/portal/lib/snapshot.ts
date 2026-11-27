import "server-only";
import { explainAll, toDigest, type ExplainOptions } from "./explain";
import { kvGet, kvMGet, kvSet, wsKey } from "./store";
import {
  SNAPSHOT_SCHEMA_VERSION,
  type ChecksState,
  type Digest,
  type PullRequest,
  type RaidItem,
  type RaidType,
  type ReviewState,
  type Snapshot,
  type StatusCategory,
  type StoredSnapshot,
  type Ticket,
} from "./types";

/**
 * The PM snapshot a workspace's agent (Relay) pushes. A strict, small, read-only summary: titles,
 * keys, statuses, names and links. Anything outside this shape is rejected or dropped, so even a
 * misbehaving sender cannot use the endpoint to store arbitrary data.
 */
export const MAX_SNAPSHOT_BYTES = 256 * 1024;
const MAX_ITEMS = 200;
const SNAPSHOT_TTL = 14 * 86_400;
const DIGEST_TTL = 16 * 86_400;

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

function date(r: Record<string, unknown>, k: string, at: string): string {
  const v = r[k];
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw new Invalid(`${at}.${k} must be a date`);
  return new Date(v).toISOString();
}

function maybeDate(r: Record<string, unknown>, k: string, at: string): string | null {
  const v = r[k];
  return v === null || v === undefined || v === "" ? null : date(r, k, at);
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function names(v: unknown, max: number): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string").slice(0, max).map((x) => x.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80)).filter(Boolean)
    : [];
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

const STATUS: readonly StatusCategory[] = ["todo", "in_progress", "done", "unknown"];
const REVIEW: readonly ReviewState[] = ["approved", "changes_requested", "review_required", "none", "unknown"];
const CHECKS: readonly ChecksState[] = ["success", "failure", "pending", "none", "unknown"];
const RAID: readonly RaidType[] = ["risk", "assumption", "issue", "dependency"];

export type ParseResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string };

export function parseSnapshot(input: unknown): ParseResult {
  try {
    const r = obj(input, "snapshot");
    if (r.schemaVersion !== SNAPSHOT_SCHEMA_VERSION)
      throw new Invalid(`schemaVersion must be ${SNAPSHOT_SCHEMA_VERSION}; update Relay to the latest site-snapshot version`);
    const src = obj(r.source, "source");
    const snapshot: Snapshot = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      generatedAt: date(r, "generatedAt", "snapshot"),
      source: { app: text(src, "app", "source", 40), github: text(src, "github", "source", 40, false), jira: text(src, "jira", "source", 40, false) },
      tickets: list(r.tickets, "tickets", (t, at): Ticket => ({
        key: text(t, "key", at, 40),
        title: text(t, "title", at),
        status: text(t, "status", at, 60, false),
        statusCategory: oneOf(t.statusCategory, STATUS, "unknown"),
        priority: text(t, "priority", at, 40, false),
        type: text(t, "type", at, 40, false),
        project: text(t, "project", at, 60, false),
        assignee: text(t, "assignee", at, 80, false),
        createdAt: date(t, "createdAt", at),
        updatedAt: date(t, "updatedAt", at),
        statusSince: maybeDate(t, "statusSince", at),
        dueDate: maybeDate(t, "dueDate", at),
        url: link(t, "url", at),
      })),
      pullRequests: list(r.pullRequests, "pullRequests", (p, at): PullRequest => {
        if (!Number.isInteger(p.number) || (p.number as number) < 1) throw new Invalid(`${at}.number must be a positive integer`);
        return {
          repo: text(p, "repo", at, 120),
          number: p.number as number,
          title: text(p, "title", at),
          author: text(p, "author", at, 80, false),
          draft: p.draft === true,
          requestedFromMe: p.requestedFromMe === true,
          createdAt: date(p, "createdAt", at),
          updatedAt: date(p, "updatedAt", at),
          url: link(p, "url", at),
          reviewers: names(p.reviewers, 10),
          reviewState: oneOf(p.reviewState, REVIEW, "unknown"),
          checks: oneOf(p.checks, CHECKS, "unknown"),
          failingChecks: names(p.failingChecks, 5),
        };
      }),
      raid: list(r.raid, "raid", (x, at): RaidItem => {
        const type = text(x, "type", at, 20) as RaidType;
        if (!RAID.includes(type)) throw new Invalid(`${at}.type must be one of ${RAID.join(", ")}`);
        return {
          key: text(x, "key", at, 40),
          type,
          title: text(x, "title", at),
          status: text(x, "status", at, 60, false),
          priority: text(x, "priority", at, 40, false),
          owner: text(x, "owner", at, 80, false),
          project: text(x, "project", at, 60, false),
          dueDate: maybeDate(x, "dueDate", at),
          updatedAt: date(x, "updatedAt", at),
          url: link(x, "url", at),
        };
      }),
      warnings: names(r.warnings, 10).map((w) => w.slice(0, 300)),
    };
    return { ok: true, snapshot };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message };
    throw err;
  }
}

// ------------------------------------------------------------------ storage, always per workspace

export const loadSnapshot = (workspaceId: string) => kvGet<StoredSnapshot>(wsKey(workspaceId, "snapshot"));

/** Stores the snapshot and today's digest (the item list and colours, used for "what changed"). */
export async function saveSnapshot(workspaceId: string, s: StoredSnapshot, opts: ExplainOptions): Promise<void> {
  await kvSet(wsKey(workspaceId, "snapshot"), s, SNAPSHOT_TTL);
  const digest = toDigest(explainAll(s, opts), s.generatedAt);
  await kvSet(wsKey(workspaceId, "digest", digest.date), digest, DIGEST_TTL);
}

/** The digest from about a week ago: exactly 7 days back if present, else the oldest of the last 7 days. */
export async function loadWeekAgoDigest(workspaceId: string, now: number): Promise<Digest | null> {
  const dates = [7, 6, 5, 4, 3, 2, 1].map((d) => new Date(now - d * 86_400_000).toISOString().slice(0, 10));
  const found = await kvMGet<Digest>(dates.map((d) => wsKey(workspaceId, "digest", d)));
  return found.find((d) => d !== null) ?? null;
}

/** A viewer limited to some projects only sees those Jira keys and repos. Owners see everything. */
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
