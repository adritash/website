import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Private portal tests. They need a server started with test-only PORTAL_* values, plus:
 *   PORTAL_TEST_EMAIL, PORTAL_TEST_PASSWORD, PORTAL_TEST_TOTP (owner with TOTP),
 *   PORTAL_TEST_CLIENT_EMAIL (client scoped to RELAY, same password, no TOTP), PORTAL_INGEST_SECRET.
 * Without them the suite is skipped. See docs/portal.md.
 */
const E = process.env;
const ready = Boolean(E.PORTAL_TEST_EMAIL && E.PORTAL_TEST_PASSWORD && E.PORTAL_TEST_TOTP && E.PORTAL_INGEST_SECRET);
test.skip(!ready, "PORTAL_TEST_* environment not set");
test.describe.configure({ mode: "serial" });

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret: string, t = Date.now()) {
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const ch of secret) {
    value = (value << 5) | ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const o = mac[mac.length - 1] & 0xf;
  return ((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

function signed(body: string, secret = E.PORTAL_INGEST_SECRET!, ts = Math.floor(Date.now() / 1000)) {
  return {
    "content-type": "application/json",
    "x-portal-timestamp": String(ts),
    "x-portal-signature": `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`,
  };
}

const snapshot = (generatedAt = new Date().toISOString()) => ({
  schemaVersion: 1,
  generatedAt,
  source: { app: "relay", github: "live", jira: "live" },
  tickets: [
    { key: "RELAY-1", title: "Design notification preferences", status: "In Progress", statusCategory: "in_progress", priority: "High", type: "Task", project: "RELAY", assignee: "Raj", updatedAt: generatedAt, url: "https://adritash.atlassian.net/browse/RELAY-1" },
    { key: "OTHER-9", title: "Unrelated client work", status: "To Do", statusCategory: "todo", priority: "Low", type: "Task", project: "OTHER", assignee: "", updatedAt: generatedAt, url: "https://adritash.atlassian.net/browse/OTHER-9" },
  ],
  pullRequests: [
    { repo: "adritash/website", number: 42, title: "Add portal", author: "draj21", draft: false, requestedFromMe: true, createdAt: generatedAt, updatedAt: generatedAt, url: "https://github.com/adritash/website/pull/42" },
  ],
  raid: [
    { key: "RELAY-7", type: "risk", title: "Vendor API rate limits", status: "Open", priority: "Highest", owner: "Raj", project: "RELAY", dueDate: "2026-12-10T00:00:00.000Z", updatedAt: generatedAt, url: "https://adritash.atlassian.net/browse/RELAY-7" },
    { key: "RELAY-8", type: "dependency", title: "Client SSO decision", status: "Open", priority: "Medium", owner: "", project: "RELAY", dueDate: null, updatedAt: generatedAt, url: "https://adritash.atlassian.net/browse/RELAY-8" },
  ],
  warnings: [],
});

async function signIn(page: Page, email: string, code?: string) {
  await page.goto("/portal/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E.PORTAL_TEST_PASSWORD!);
  if (code !== undefined) await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("signed-out visitors are sent to the sign-in page", async ({ page }) => {
  const res = await page.goto("/portal");
  expect(page.url()).toContain("/portal/login");
  expect(res?.headers()["x-robots-tag"]).toContain("noindex");
  expect(res?.headers()["cache-control"]).toContain("no-store");
});

test("portal is excluded from robots and sitemap", async ({ request }) => {
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /portal");
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/portal");
});

test("ingest rejects unsigned, wrongly signed, replayed and malformed requests", async ({ request }) => {
  const body = JSON.stringify(snapshot());
  expect((await request.post("/api/portal/snapshot", { data: body, headers: { "content-type": "application/json" } })).status()).toBe(401);
  expect((await request.post("/api/portal/snapshot", { data: body, headers: signed(body, "x".repeat(43)) })).status()).toBe(401);
  const old = Math.floor(Date.now() / 1000) - 3600;
  expect((await request.post("/api/portal/snapshot", { data: body, headers: signed(body, undefined, old) })).status()).toBe(401);
  const bad = JSON.stringify({ ...snapshot(), tickets: [{ key: "X-1", title: "t", updatedAt: new Date().toISOString(), url: "https://evil.example.com/x" }] });
  const r = await request.post("/api/portal/snapshot", { data: bad, headers: signed(bad) });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toContain("github.com or *.atlassian.net");
  expect((await request.get("/api/portal/snapshot")).status()).toBe(405);
});

test("ingest accepts a valid signed snapshot and refuses an older one", async ({ request }) => {
  const body = JSON.stringify(snapshot());
  const ok = await request.post("/api/portal/snapshot", { data: body, headers: signed(body) });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ ok: true, counts: { tickets: 2, pullRequests: 1, raid: 2 } });
  const older = JSON.stringify(snapshot(new Date(Date.now() - 86_400_000).toISOString()));
  expect((await request.post("/api/portal/snapshot", { data: older, headers: signed(older) })).status()).toBe(409);
});

test("wrong password or missing code is refused with one generic message", async ({ page }) => {
  await signIn(page, E.PORTAL_TEST_EMAIL!, "000000");
  await expect(page.getByText("didn't match")).toBeVisible();
  await signIn(page, "nobody@portal.test", "123456");
  await expect(page.getByText("didn't match")).toBeVisible();
  expect(page.url()).toContain("/portal/login");
});

test("owner signs in with password and code, sees everything, and signs out", async ({ page, context }) => {
  await signIn(page, E.PORTAL_TEST_EMAIL!, totp(E.PORTAL_TEST_TOTP!));
  await page.waitForURL(/\/portal$/);
  await expect(page.getByRole("heading", { name: "PM dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "RELAY-1" })).toBeVisible();
  await expect(page.getByRole("link", { name: "OTHER-9" })).toBeVisible();
  await expect(page.getByRole("link", { name: "website#42" })).toBeVisible();
  await expect(page.getByText("Vendor API rate limits")).toBeVisible();
  await expect(page.getByText("Your review", { exact: true })).toBeVisible();

  const cookie = (await context.cookies()).find((c) => c.name.includes("adritash-portal"));
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/portal\/login$/);
  await page.goto("/portal");
  expect(page.url()).toContain("/portal/login");
});

test("a tampered session cookie is ignored", async ({ page, context }) => {
  await signIn(page, E.PORTAL_TEST_EMAIL!, totp(E.PORTAL_TEST_TOTP!));
  await page.waitForURL(/\/portal$/);
  const cookie = (await context.cookies()).find((c) => c.name.includes("adritash-portal"))!;
  const [data, mac] = cookie.value.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, "base64url").toString()), sub: "client" })).toString("base64url");
  await context.clearCookies();
  await context.addCookies([{ ...cookie, value: `${forged}.${mac}` }]);
  await page.goto("/portal");
  expect(page.url()).toContain("/portal/login");
});

test("a client account only sees its own projects", async ({ page }) => {
  test.skip(!E.PORTAL_TEST_CLIENT_EMAIL, "no client test account");
  await signIn(page, E.PORTAL_TEST_CLIENT_EMAIL!);
  await page.waitForURL(/\/portal$/);
  await expect(page.getByRole("link", { name: "RELAY-1" })).toBeVisible();
  await expect(page.getByRole("link", { name: "OTHER-9" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "website#42" })).toHaveCount(0);
});
