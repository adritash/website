import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Tiny key-value store. Production: Upstash Redis over its REST API (UPSTASH_REDIS_REST_URL/TOKEN,
 * or KV_REST_API_URL/TOKEN from Vercel's Upstash integration). Local development: JSON files under
 * .portal-data/ (git-ignored). Vercel's filesystem is read-only, so production needs Redis.
 *
 * Every key a feature writes goes through `wsKey`, so customer data is always namespaced by workspace.
 */
export function wsKey(workspaceId: string, ...parts: string[]) {
  if (!/^[a-z0-9-]+$/.test(workspaceId)) throw new Error("invalid workspace id");
  return ["portal", "ws", workspaceId, ...parts].join(":");
}

function redisEnv() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

export function storeKind(): "redis" | "file" | "none" {
  if (redisEnv()) return "redis";
  return process.env.VERCEL ? "none" : "file";
}

async function redis(command: (string | number)[]): Promise<unknown> {
  const env = redisEnv()!;
  const res = await fetch(env.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Store request failed (${res.status})`);
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (body.error) throw new Error("Store returned an error");
  return body.result;
}

const fileFor = (key: string) => path.join(process.cwd(), ".portal-data", `${key.replace(/[^a-zA-Z0-9-]/g, "_")}.json`);

export async function kvSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const json = JSON.stringify(value);
  const kind = storeKind();
  if (kind === "redis") await redis(["SET", key, json, "EX", ttlSeconds]);
  else if (kind === "file") {
    await fs.mkdir(path.dirname(fileFor(key)), { recursive: true });
    await fs.writeFile(fileFor(key), json, { mode: 0o600 });
  } else throw new Error("No store configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.");
}

export async function kvGet<T>(key: string): Promise<T | null> {
  return (await kvMGet<T>([key]))[0];
}

export async function kvMGet<T>(keys: string[]): Promise<(T | null)[]> {
  if (!keys.length) return [];
  const kind = storeKind();
  try {
    if (kind === "redis") {
      const raw = (await redis(["MGET", ...keys])) as (string | null)[];
      return raw.map((r) => (typeof r === "string" ? (JSON.parse(r) as T) : null));
    }
    if (kind === "file") {
      return Promise.all(
        keys.map((k) =>
          fs.readFile(fileFor(k), "utf8").then(
            (t) => JSON.parse(t) as T,
            () => null
          )
        )
      );
    }
  } catch (err) {
    console.error("Portal store read failed:", err instanceof Error ? err.message : err);
  }
  return keys.map(() => null);
}

/** Fixed-window counter for rate limits. Falls back to memory when no store is set (per instance only). */
const memory = new Map<string, { count: number; resetAt: number }>();

export async function hitCounter(key: string, windowMs: number): Promise<{ count: number; retryAfterSeconds: number }> {
  if (storeKind() === "redis") {
    try {
      const env = redisEnv()!;
      const res = await fetch(`${env.url}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
        // SET NX starts the window once; INCR counts within it. Works on every Redis version.
        body: JSON.stringify([["SET", key, 0, "PX", windowMs, "NX"], ["INCR", key], ["PTTL", key]]),
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const [, inc, ttl] = (await res.json()) as { result?: number }[];
        return { count: inc?.result ?? 1, retryAfterSeconds: Math.max(1, Math.ceil((ttl?.result ?? windowMs) / 1000)) };
      }
    } catch {
      /* fall back to memory */
    }
  }
  const now = Date.now();
  const e = memory.get(key);
  if (!e || e.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: now + windowMs });
    return { count: 1, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  }
  e.count += 1;
  return { count: e.count, retryAfterSeconds: Math.max(1, Math.ceil((e.resetAt - now) / 1000)) };
}

export async function rateLimit(key: string, limit: number, windowMs: number) {
  const r = await hitCounter(`portal:rl:${key}`, windowMs);
  return { allowed: r.count <= limit, retryAfterSeconds: r.retryAfterSeconds };
}
