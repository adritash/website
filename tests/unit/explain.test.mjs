// Unit tests for the plain-language engine. Run: npm run test:unit (Node's built-in runner; Node 22.18+ reads .ts directly).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { daysUntil, diffDigest, explainPr, explainRaid, explainTicket, headline, summarize, toDigest } from "../../src/portal/lib/explain.ts";

const NOW = Date.parse("2026-11-27T10:00:00Z");
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const opts = { now: NOW, aliases: { draj21: "Raj", "Dwaipayan Rajguru": "Raj" } };

const pr = (over = {}) => ({
  repo: "adritash/website", number: 42, title: "Add portal", author: "draj21", draft: false, requestedFromMe: false,
  createdAt: daysAgo(0), updatedAt: daysAgo(0), url: "https://github.com/adritash/website/pull/42",
  reviewers: [], reviewState: "none", checks: "success", failingChecks: [], ...over,
});
const ticket = (over = {}) => ({
  key: "RELAY-1", title: "Design notification preferences", status: "In Progress", statusCategory: "in_progress", priority: "Medium",
  type: "Task", project: "RELAY", assignee: "Dwaipayan Rajguru", createdAt: daysAgo(10), updatedAt: daysAgo(1), statusSince: daysAgo(3),
  dueDate: null, url: "https://adritash.atlassian.net/browse/RELAY-1", ...over,
});
const raid = (over = {}) => ({
  key: "RELAY-20", type: "risk", title: "Vendor API limits", status: "Open", priority: "Medium", owner: "Raj", project: "RELAY",
  dueDate: null, updatedAt: daysAgo(1), url: "https://adritash.atlassian.net/browse/RELAY-20", ...over,
});

describe("pull requests", () => {
  it("open with nobody asked to review: amber after 1 day, waiting on the author", () => {
    const fresh = explainPr(pr(), opts);
    assert.equal(fresh.health, "green");
    const e = explainPr(pr({ createdAt: daysAgo(1) }), opts);
    assert.equal(e.health, "amber");
    assert.equal(e.sentence, "Finished code, but nobody has been asked to review it yet.");
    assert.equal(e.waitingOn, "Raj");
  });
  it("review requested: names the reviewer, green < 2 days, amber at 2, red at 5", () => {
    const base = { reviewers: ["priya"], reviewState: "review_required" };
    assert.equal(explainPr(pr({ ...base, createdAt: daysAgo(1) }), opts).health, "green");
    assert.equal(explainPr(pr({ ...base, createdAt: daysAgo(2) }), opts).health, "amber");
    const red = explainPr(pr({ ...base, createdAt: daysAgo(5) }), opts);
    assert.equal(red.health, "red");
    assert.equal(red.sentence, "Waiting for priya to check the code.");
    assert.equal(red.waitingOn, "priya");
    assert.match(red.why, /Open for 5 days/);
  });
  it("lists several reviewers in plain English", () => {
    assert.equal(explainPr(pr({ reviewers: ["priya", "sam", "team platform"], reviewState: "review_required" }), opts).sentence, "Waiting for priya, sam and team platform to check the code.");
  });
  it("changes requested: amber, back with the developer", () => {
    const e = explainPr(pr({ reviewState: "changes_requested" }), opts);
    assert.equal(e.health, "amber");
    assert.equal(e.waitingOn, "Raj");
    assert.match(e.sentence, /asked for changes/);
  });
  it("failing checks: red, names the check, beats every other state", () => {
    const e = explainPr(pr({ checks: "failure", failingChecks: ["Vercel"], reviewState: "approved" }), opts);
    assert.equal(e.health, "red");
    assert.match(e.why, /Vercel/);
  });
  it("approved: green, ready to go live", () => {
    const e = explainPr(pr({ reviewState: "approved", createdAt: daysAgo(9) }), opts);
    assert.equal(e.health, "green");
    assert.equal(e.sentence, "Approved and ready to go live.");
  });
  it("keeps the tool's status in plain words, never bare 'none'", () => {
    assert.equal(explainPr(pr(), opts).rawStatus, "Open · no review yet · checks passing");
    assert.equal(explainPr(pr({ reviewState: "changes_requested", checks: "pending" }), opts).rawStatus, "Open · changes requested · checks running");
  });
  it("draft: grey and not counted", () => {
    assert.equal(explainPr(pr({ draft: true, createdAt: daysAgo(30) }), opts).health, "grey");
  });
  it("missing review details: says so instead of guessing", () => {
    const e = explainPr(pr({ reviewState: "unknown", checks: "unknown" }), opts);
    assert.match(e.why, /not available/);
    assert.equal(e.waitingOn, "A reviewer");
  });
});

describe("tickets", () => {
  it("in progress with recent update: green, uses the alias", () => {
    const e = explainTicket(ticket(), opts);
    assert.equal(e.health, "green");
    assert.equal(e.sentence, "Being worked on by Raj.");
    assert.equal(e.waitingOn, "Raj");
  });
  it("in progress with no update for 5 days: amber; 10 days: red", () => {
    assert.equal(explainTicket(ticket({ updatedAt: daysAgo(5) }), opts).health, "amber");
    assert.equal(explainTicket(ticket({ updatedAt: daysAgo(10) }), opts).health, "red");
  });
  it("unassigned: amber, or red when high priority; waiting on Nobody", () => {
    const e = explainTicket(ticket({ assignee: "" }), opts);
    assert.equal(e.health, "amber");
    assert.equal(e.waitingOn, "Nobody");
    assert.equal(explainTicket(ticket({ assignee: "", priority: "High" }), opts).health, "red");
  });
  it("past due date: red with how late", () => {
    const e = explainTicket(ticket({ statusCategory: "todo", dueDate: "2026-11-24T00:00:00.000Z" }), opts);
    assert.equal(e.health, "red");
    assert.match(e.why, /due 3 days ago/);
  });
  it("due soon: amber; due today: amber", () => {
    assert.equal(explainTicket(ticket({ statusCategory: "todo", dueDate: "2026-11-29T00:00:00.000Z" }), opts).health, "amber");
    assert.equal(explainTicket(ticket({ statusCategory: "todo", dueDate: "2026-11-27T00:00:00.000Z" }), opts).health, "amber");
    assert.equal(explainTicket(ticket({ statusCategory: "todo", dueDate: "2026-12-20T00:00:00.000Z" }), opts).health, "green");
  });
  it("planned work is green and says so", () => {
    assert.equal(explainTicket(ticket({ statusCategory: "todo" }), opts).sentence, "Planned for Raj, not started yet.");
  });
});

describe("RAID", () => {
  it("high risk is red, medium amber, low green", () => {
    assert.equal(explainRaid(raid({ priority: "Highest" }), opts).health, "red");
    assert.equal(explainRaid(raid(), opts).health, "amber");
    assert.equal(explainRaid(raid({ priority: "Low" }), opts).health, "green");
  });
  it("explains each RAID word", () => {
    assert.equal(explainRaid(raid(), opts).sentence, "Risk: something that might go wrong.");
    assert.equal(explainRaid(raid({ type: "dependency" }), opts).sentence, "Dependency: something we need from someone else.");
  });
  it("dependency due within 3 days is amber, overdue is red", () => {
    assert.equal(explainRaid(raid({ type: "dependency", dueDate: "2026-11-29T00:00:00.000Z" }), opts).health, "amber");
    assert.equal(explainRaid(raid({ type: "dependency", dueDate: "2026-11-20T00:00:00.000Z" }), opts).health, "red");
  });
  it("an item nobody owns is at least amber", () => {
    const e = explainRaid(raid({ type: "assumption", owner: "" }), opts);
    assert.equal(e.health, "amber");
    assert.equal(e.waitingOn, "Nobody");
  });
});

describe("summary", () => {
  const snap = {
    pullRequests: [pr({ reviewers: ["priya"], reviewState: "review_required", createdAt: daysAgo(6) }), pr({ number: 43, draft: true })],
    tickets: [ticket(), ticket({ key: "RELAY-2", assignee: "", priority: "High" })],
    raid: [raid({ type: "dependency", owner: "Client" })],
  };
  const s = summarize(snap, opts);
  it("counts by health and writes a headline", () => {
    assert.deepEqual(s.counts, { red: 2, amber: 0, green: 2, grey: 1 });
    assert.equal(s.headline, "2 items need action now. 2 more are on track.");
  });
  it("puts red items first in attention", () => {
    assert.deepEqual(s.attention.map((i) => i.health), ["red", "red"]);
  });
  it("groups who is waiting on whom, worst first, drafts excluded", () => {
    assert.deepEqual(s.waitingOn.map((p) => [p.name, p.items.length]), [["Nobody", 1], ["priya", 1], ["Client", 1], ["Raj", 1]]);
  });
  it("builds one card per project with its worst health", () => {
    assert.deepEqual(s.projects.map((p) => [p.name, p.health]), [["RELAY", "red"], ["website", "red"]]);
  });
  it("headline variants", () => {
    assert.equal(headline({ red: 0, amber: 0, green: 3, grey: 0 }), "Nothing needs attention right now. 3 items are moving normally.");
    assert.equal(headline({ red: 0, amber: 1, green: 0, grey: 0 }), "1 item is worth watching.");
    assert.equal(headline({ red: 0, amber: 0, green: 0, grey: 0 }), "There is nothing open right now.");
  });
  it("diffs against an earlier digest", () => {
    const before = toDigest(summarize({ pullRequests: [], tickets: [ticket(), ticket({ key: "RELAY-9" })], raid: [raid({ type: "dependency", owner: "Client" })] }, { ...opts, now: NOW - 7 * 86_400_000 }).items, daysAgo(7));
    const c = diffDigest(before, s.items);
    assert.equal(c.since, "2026-11-20");
    assert.deepEqual(c.closed.map((x) => x.ref), ["RELAY-9"]);
    assert.deepEqual(c.opened.map((x) => x.ref).sort(), ["RELAY-2", "website #42", "website #43"]);
  });
  it("daysUntil counts calendar days", () => {
    assert.equal(daysUntil("2026-11-28T00:00:00.000Z", NOW), 1);
    assert.equal(daysUntil("2026-11-26", NOW), -1);
  });
});
