import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/**
 * Private portal tests. They need a server started with test-only values: two workspaces,
 * "adritash" (secret PORTAL_TEST_SECRET_A) and "acme" (PORTAL_TEST_SECRET_B), and these accounts,
 * all sharing PORTAL_TEST_PASSWORD:
 *   PORTAL_TEST_EMAIL          owner of both workspaces, with TOTP secret PORTAL_TEST_TOTP
 *   PORTAL_TEST_CLIENT_EMAIL   viewer of "adritash" limited to project RELAY, no TOTP
 *   PORTAL_TEST_ACME_EMAIL     viewer of "acme" only, no TOTP
 * Without them the suite is skipped. See docs/portal.md.
 */
const E = process.env;
const ready = Boolean(E.PORTAL_TEST_EMAIL && E.PORTAL_TEST_PASSWORD && E.PORTAL_TEST_TOTP && E.PORTAL_TEST_SECRET_A && E.PORTAL_TEST_SECRET_B);
test.skip(!ready, "PORTAL_TEST_* environment not set");
test.describe.configure({ mode: "serial" });

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret: string, t = Date.now()) {
  let bits = 0,
    value = 0;
  const bytes: number[] = [];
  for (const ch of secret) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const o = mac[mac.length - 1] & 0xf;
  return ((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

function signed(body: string, secret: string, workspace?: string, ts = Math.floor(Date.now() / 1000)) {
  return {
    "content-type": "application/json",
    ...(workspace ? { "x-portal-workspace": workspace } : {}),
    "x-portal-timestamp": String(ts),
    "x-portal-signature": `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`,
  };
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const adritash = (generatedAt = new Date().toISOString()) => ({
  schemaVersion: 2,
  generatedAt,
  source: { app: "relay", github: "live", jira: "live" },
  tickets: [
    { key: "RELAY-1", title: "Design notification preferences", status: "In Progress", statusCategory: "in_progress", priority: "Medium", type: "Task", project: "RELAY", assignee: "Dwaipayan Rajguru", createdAt: daysAgo(10), updatedAt: daysAgo(1), statusSince: daysAgo(3), dueDate: null, url: "https://adritash.atlassian.net/browse/RELAY-1" },
    { key: "OTHER-9", title: "Unrelated client work", status: "To Do", statusCategory: "todo", priority: "High", type: "Task", project: "OTHER", assignee: "", createdAt: daysAgo(2), updatedAt: daysAgo(2), statusSince: null, dueDate: null, url: "https://adritash.atlassian.net/browse/OTHER-9" },
  ],
  pullRequests: [
    { repo: "adritash/website", number: 42, title: "Add portal", author: "draj21", draft: false, requestedFromMe: true, createdAt: daysAgo(6), updatedAt: daysAgo(1), url: "https://github.com/adritash/website/pull/42", reviewers: ["priya"], reviewState: "review_required", checks: "success", failingChecks: [] },
  ],
  raid: [
    { key: "RELAY-7", type: "risk", title: "Vendor API rate limits", status: "Open", priority: "Highest", owner: "Raj", project: "RELAY", dueDate: "2026-12-10T00:00:00.000Z", updatedAt: generatedAt, url: "https://adritash.atlassian.net/browse/RELAY-7" },
  ],
  warnings: [],
});

const acme = () => ({
  schemaVersion: 2,
  generatedAt: new Date().toISOString(),
  source: { app: "relay", github: "live", jira: "off" },
  tickets: [],
  pullRequests: [
    { repo: "acme/api", number: 7, title: "Acme secret billing change", author: "ana", draft: false, requestedFromMe: false, createdAt: daysAgo(0), updatedAt: daysAgo(0), url: "https://github.com/acme/api/pull/7", reviewers: [], reviewState: "approved", checks: "success", failingChecks: [] },
  ],
  raid: [],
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

test("ingest rejects unsigned, wrong-workspace, replayed and malformed requests", async ({ request }) => {
  const body = JSON.stringify(adritash());
  const post = (headers: Record<string, string>, data = body) => request.post("/api/portal/snapshot", { data, headers });
  expect((await post({ "content-type": "application/json" })).status()).toBe(401);
  // Another customer's secret cannot write into this workspace.
  expect((await post(signed(body, E.PORTAL_TEST_SECRET_B!, "adritash"))).status()).toBe(401);
  // With two workspaces, the workspace must be named.
  expect((await post(signed(body, E.PORTAL_TEST_SECRET_A!))).status()).toBe(401);
  expect((await post(signed(body, E.PORTAL_TEST_SECRET_A!, "nope"))).status()).toBe(401);
  expect((await post(signed(body, E.PORTAL_TEST_SECRET_A!, "adritash", Math.floor(Date.now() / 1000) - 3600))).status()).toBe(401);
  const bad = JSON.stringify({ ...adritash(), tickets: [{ ...adritash().tickets[0], url: "https://evil.example.com/x" }] });
  const r = await post(signed(bad, E.PORTAL_TEST_SECRET_A!, "adritash"), bad);
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toContain("github.com or *.atlassian.net");
  const v1 = JSON.stringify({ ...adritash(), schemaVersion: 1 });
  expect((await post(signed(v1, E.PORTAL_TEST_SECRET_A!, "adritash"), v1)).status()).toBe(400);
  expect((await request.get("/api/portal/snapshot")).status()).toBe(405);
});

test("ingest stores each workspace separately and refuses an older snapshot", async ({ request }) => {
  const a = JSON.stringify(adritash());
  const ok = await request.post("/api/portal/snapshot", { data: a, headers: signed(a, E.PORTAL_TEST_SECRET_A!, "adritash") });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ ok: true, workspace: "adritash", counts: { tickets: 2, pullRequests: 1, raid: 1 } });
  const b = JSON.stringify(acme());
  expect((await request.post("/api/portal/snapshot", { data: b, headers: signed(b, E.PORTAL_TEST_SECRET_B!, "acme") })).status()).toBe(200);
  const older = JSON.stringify(adritash(new Date(Date.now() - 86_400_000).toISOString()));
  expect((await request.post("/api/portal/snapshot", { data: older, headers: signed(older, E.PORTAL_TEST_SECRET_A!, "adritash") })).status()).toBe(409);
});

test("wrong password or missing code is refused with one generic message", async ({ page }) => {
  await signIn(page, E.PORTAL_TEST_EMAIL!, "000000");
  await expect(page.getByText("didn't match")).toBeVisible();
  await signIn(page, "nobody@portal.test", "123456");
  await expect(page.getByText("didn't match")).toBeVisible();
  expect(page.url()).toContain("/portal/login");
});

test("owner sees a plain-language summary, can switch workspace, and signs out", async ({ page, context }) => {
  await signIn(page, E.PORTAL_TEST_EMAIL!, totp(E.PORTAL_TEST_TOTP!));
  await page.waitForURL(/\/portal$/);
  await expect(page.getByRole("heading", { name: "Project status" })).toBeVisible();
  // Headline: PR waiting 6 days (red), unassigned high-priority ticket (red), highest-priority risk (red).
  await expect(page.getByRole("heading", { name: "3 items need action now. 1 more is on track." })).toBeVisible();
  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention.getByText("Waiting for priya to check the code.")).toBeVisible();
  await expect(attention.getByText("Nobody is assigned to this yet.")).toBeVisible();
  await expect(attention.getByText("Your review")).toBeVisible();
  // Aliases merge the GitHub login and Jira name into one person.
  const waiting = page.getByRole("region", { name: "Who is waiting on whom" });
  await expect(waiting.getByText("Raj", { exact: true })).toBeVisible();
  await expect(waiting.getByText("draj21")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Projects" }).getByText("RELAY", { exact: true })).toBeVisible();
  // Filterable full list.
  const all = page.getByRole("region", { name: "Everything open" });
  await all.getByRole("button", { name: /RAID log/ }).click();
  await expect(all.getByText("Vendor API rate limits")).toBeVisible();
  await expect(all.getByText("Design notification preferences")).toHaveCount(0);
  await all.getByRole("button", { name: /Everything/ }).click();
  await all.getByPlaceholder("Search by title, person or project").fill("notification");
  await expect(all.getByText("Design notification preferences")).toBeVisible();
  await expect(all.getByText("Vendor API rate limits")).toHaveCount(0);

  const cookie = (await context.cookies()).find((c) => c.name.includes("adritash-portal"));
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");

  await page.getByLabel("Workspace").selectOption("acme");
  await page.getByRole("button", { name: "Switch workspace" }).click();
  await expect(page.getByText("Acme Ltd · private · read only", { exact: false })).toBeVisible();
  await expect(page.getByText("Acme secret billing change").first()).toBeVisible();
  await expect(page.getByText("Vendor API rate limits")).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/portal\/login$/);
  await page.goto("/portal");
  expect(page.url()).toContain("/portal/login");
});

test("a tampered session cookie is ignored, including a swapped workspace", async ({ page, context }) => {
  test.skip(!E.PORTAL_TEST_ACME_EMAIL, "no acme test account");
  await signIn(page, E.PORTAL_TEST_ACME_EMAIL!);
  await page.waitForURL(/\/portal$/);
  const cookie = (await context.cookies()).find((c) => c.name.includes("adritash-portal"))!;
  const [data, mac] = cookie.value.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, "base64url").toString()), ws: "adritash" })).toString("base64url");
  await context.clearCookies();
  await context.addCookies([{ ...cookie, value: `${forged}.${mac}` }]);
  await page.goto("/portal");
  expect(page.url()).toContain("/portal/login");
});

test("one customer never sees another customer's data", async ({ page }) => {
  test.skip(!E.PORTAL_TEST_ACME_EMAIL, "no acme test account");
  await signIn(page, E.PORTAL_TEST_ACME_EMAIL!);
  await page.waitForURL(/\/portal$/);
  await expect(page.getByText("Acme secret billing change").first()).toBeVisible();
  for (const other of ["RELAY-1", "Vendor API rate limits", "Add portal", "OTHER-9"]) await expect(page.getByText(other)).toHaveCount(0);
  // No switcher: Ana belongs to one workspace only.
  await expect(page.getByLabel("Workspace")).toHaveCount(0);
});

test("a viewer limited to some projects only sees those", async ({ page }) => {
  test.skip(!E.PORTAL_TEST_CLIENT_EMAIL, "no client test account");
  await signIn(page, E.PORTAL_TEST_CLIENT_EMAIL!);
  await page.waitForURL(/\/portal$/);
  await expect(page.getByRole("link", { name: "RELAY-1" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "OTHER-9" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "website #42" })).toHaveCount(0);
  await expect(page.getByText("Your review")).toHaveCount(0);
});
