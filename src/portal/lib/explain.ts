/**
 * The plain-language engine: turns raw GitHub and Jira states into a sentence, a "waiting on"
 * person and a health colour that someone who never uses those tools can follow.
 *
 * Pure and type-only imports, so it is tested directly with `node --test` (tests/unit).
 * Every rule here is mirrored by a row in the plan's "How raw states turn into plain words" table.
 */
import type {
  Digest,
  Explained,
  Health,
  PullRequest,
  RaidItem,
  RaidType,
  Snapshot,
  Thresholds,
  Ticket,
} from "./types";

export const DEFAULT_THRESHOLDS: Thresholds = {
  reviewAmberDays: 2,
  reviewRedDays: 5,
  noReviewerAmberDays: 1,
  staleAmberDays: 5,
  staleRedDays: 10,
  dueSoonDays: 3,
};

export type ExplainOptions = {
  now: number;
  thresholds?: Partial<Thresholds>;
  /** Maps tool names (GitHub logins, Jira display names) to one display name per person. */
  aliases?: Record<string, string>;
};

const DAY = 86_400_000;
const HIGH = /^(highest|high|critical|blocker|urgent|p0|p1)$/i;
const RANK: Record<Health, number> = { red: 0, amber: 1, green: 2, grey: 3 };

export function worst(a: Health, b: Health): Health {
  return RANK[a] <= RANK[b] ? a : b;
}

function days(fromIso: string | null | undefined, now: number): number {
  if (!fromIso) return 0;
  const t = Date.parse(fromIso);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now - t) / DAY));
}

/** Calendar days from today until a due date (negative = overdue). Due dates are whole days in UTC. */
export function daysUntil(dueIso: string, now: number): number {
  const due = Date.parse(dueIso.slice(0, 10) + "T00:00:00Z");
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z");
  return Math.round((due - today) / DAY);
}

export function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

function ago(n: number) {
  return n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

function list(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function makeNamer(aliases: Record<string, string> = {}) {
  const map = new Map(Object.entries(aliases).map(([k, v]) => [k.toLowerCase(), v]));
  return (n: string | null | undefined) => {
    const raw = (n ?? "").trim();
    return raw ? map.get(raw.toLowerCase()) ?? raw : "";
  };
}

/** Due-date overlay shared by tickets and RAID items. */
function dueCheck(dueDate: string | null, now: number, t: Thresholds): { health: Health; why: string } | null {
  if (!dueDate) return null;
  const d = daysUntil(dueDate, now);
  if (d < 0) return { health: "red", why: `It was due ${plural(-d, "day")} ago.` };
  if (d === 0) return { health: "amber", why: "It is due today." };
  if (d <= t.dueSoonDays) return { health: "amber", why: `It is due in ${plural(d, "day")}.` };
  return null;
}

// ------------------------------------------------------------------ pull requests

export function explainPr(pr: PullRequest, opts: ExplainOptions): Explained {
  const t = { ...DEFAULT_THRESHOLDS, ...opts.thresholds };
  const name = makeNamer(opts.aliases);
  const author = name(pr.author) || "the developer";
  const reviewers = [...new Set(pr.reviewers.map(name).filter(Boolean))];
  const open = days(pr.createdAt, opts.now);
  const quiet = days(pr.updatedAt, opts.now);
  const base = {
    id: `pr:${pr.repo}#${pr.number}`.toLowerCase(),
    kind: "pr" as const,
    ref: `${pr.repo.split("/").pop()} #${pr.number}`,
    title: pr.title,
    url: pr.url,
    project: pr.repo.split("/").pop() ?? pr.repo,
    priority: "",
    highPriority: false,
    dueDate: null,
    requestedFromMe: pr.requestedFromMe,
    ageDays: open,
  };
  const REVIEW_WORDS = { approved: "approved", changes_requested: "changes requested", review_required: "review requested", none: "no review yet", unknown: "" };
  const CHECK_WORDS = { success: "checks passing", failure: "checks failing", pending: "checks running", none: "", unknown: "" };
  const raw = [pr.draft ? "Draft" : "Open", REVIEW_WORDS[pr.reviewState], CHECK_WORDS[pr.checks]].filter(Boolean).join(" · ");
  const pendingNote = pr.checks === "pending" ? " Automatic checks are still running." : "";

  if (pr.draft) {
    return { ...base, rawStatus: raw, health: "grey", waitingOn: author, sentence: "Work in progress, not ready for review yet.", why: `${author} is still working on it; drafts are not counted.` };
  }
  if (pr.checks === "failure") {
    const which = pr.failingChecks.length ? ` (${list(pr.failingChecks.slice(0, 3))})` : "";
    return { ...base, rawStatus: raw, health: "red", waitingOn: author, sentence: "The automatic checks found a problem in this code.", why: `A check failed${which}, so ${author} needs to fix it before it can go live.` };
  }
  if (pr.reviewState === "changes_requested") {
    return { ...base, rawStatus: raw, health: "amber", waitingOn: author, sentence: `A reviewer asked for changes; it is back with ${author}.`, why: `Open for ${plural(open, "day")}; last activity ${ago(quiet)}.${pendingNote}` };
  }
  if (pr.reviewState === "approved") {
    return { ...base, rawStatus: raw, health: "green", waitingOn: author, sentence: "Approved and ready to go live.", why: `It only needs ${author} (or whoever merges) to release it.${pendingNote}` };
  }
  if (reviewers.length) {
    const health: Health = open >= t.reviewRedDays ? "red" : open >= t.reviewAmberDays ? "amber" : "green";
    return {
      ...base,
      rawStatus: raw,
      health,
      waitingOn: reviewers[0],
      sentence: `Waiting for ${list(reviewers)} to check the code.`,
      why: `Open for ${plural(open, "day")}.${health === "green" ? "" : ` Reviews here usually happen within ${plural(t.reviewAmberDays, "day")}.`}${pendingNote}`,
    };
  }
  if (pr.reviewState === "unknown") {
    const health: Health = open >= t.reviewRedDays ? "red" : open >= t.reviewAmberDays ? "amber" : "green";
    return { ...base, rawStatus: raw, health, waitingOn: "A reviewer", sentence: "Waiting for someone to review the code.", why: `Open for ${plural(open, "day")}. Reviewer details were not available.` };
  }
  const health: Health = open >= t.noReviewerAmberDays ? "amber" : "green";
  return {
    ...base,
    rawStatus: raw,
    health,
    waitingOn: author,
    sentence: "Finished code, but nobody has been asked to review it yet.",
    why: `Open for ${plural(open, "day")}. ${author} should ask a reviewer.${pendingNote}`,
  };
}

// ------------------------------------------------------------------ tickets

export function explainTicket(tk: Ticket, opts: ExplainOptions): Explained {
  const t = { ...DEFAULT_THRESHOLDS, ...opts.thresholds };
  const name = makeNamer(opts.aliases);
  const who = name(tk.assignee);
  const high = HIGH.test(tk.priority);
  const quiet = days(tk.updatedAt, opts.now);
  const inStage = days(tk.statusSince ?? tk.createdAt, opts.now);
  const base = {
    id: `ticket:${tk.key}`.toLowerCase(),
    kind: "ticket" as const,
    ref: tk.key,
    title: tk.title,
    url: tk.url,
    project: tk.project || tk.key.split("-")[0],
    priority: tk.priority,
    highPriority: high,
    dueDate: tk.dueDate,
    requestedFromMe: false,
    rawStatus: [tk.status, tk.priority && `${tk.priority} priority`].filter(Boolean).join(" · "),
  };
  const due = dueCheck(tk.dueDate, opts.now, t);

  let health: Health;
  let sentence: string;
  let why: string;
  let ageDays: number;
  if (!who) {
    health = high ? "red" : "amber";
    sentence = "Nobody is assigned to this yet.";
    why = high ? "It is high priority and has no owner." : "It needs an owner before work can start.";
    ageDays = days(tk.createdAt, opts.now);
  } else if (tk.statusCategory === "in_progress") {
    health = quiet >= t.staleRedDays ? "red" : quiet >= t.staleAmberDays ? "amber" : "green";
    sentence = `Being worked on by ${who}.`;
    why = `In this stage for ${plural(inStage, "day")}; last update ${ago(quiet)}.${health === "green" ? "" : " It may be stuck."}`;
    ageDays = quiet;
  } else if (tk.statusCategory === "todo") {
    health = "green";
    sentence = `Planned for ${who}, not started yet.`;
    why = `Waiting to start for ${plural(inStage, "day")}.`;
    ageDays = inStage;
  } else {
    health = "green";
    sentence = `${who} has it (status: ${tk.status || "unknown"}).`;
    why = `Last update ${ago(quiet)}.`;
    ageDays = quiet;
  }
  if (due) {
    health = worst(health, due.health);
    why = `${due.why} ${why}`;
  }
  return { ...base, health, sentence, why, waitingOn: who || "Nobody", ageDays };
}

// ------------------------------------------------------------------ RAID

export const RAID_MEANING: Record<RaidType, { label: string; plural: string; meaning: string }> = {
  risk: { label: "Risk", plural: "Risks", meaning: "Something that might go wrong." },
  issue: { label: "Issue", plural: "Issues", meaning: "A problem that is happening now." },
  dependency: { label: "Dependency", plural: "Dependencies", meaning: "Something we need from someone else." },
  assumption: { label: "Assumption", plural: "Assumptions", meaning: "Something we are treating as true; check it." },
};

export function explainRaid(x: RaidItem, opts: ExplainOptions): Explained {
  const t = { ...DEFAULT_THRESHOLDS, ...opts.thresholds };
  const name = makeNamer(opts.aliases);
  const who = name(x.owner);
  const high = HIGH.test(x.priority);
  const low = /^(low|lowest|minor|trivial)$/i.test(x.priority);
  const m = RAID_MEANING[x.type];
  let health: Health;
  let why: string;
  switch (x.type) {
    case "issue":
      health = low ? "amber" : "red";
      why = "It is already affecting the work.";
      break;
    case "risk":
      health = high ? "red" : low ? "green" : "amber";
      why = high ? "High-priority risk: agree a plan to prevent it." : "Keep an eye on it.";
      break;
    case "dependency":
      health = high ? "amber" : "green";
      why = "Progress depends on it arriving on time.";
      break;
    default:
      health = "green";
      why = "Confirm it is still true.";
  }
  if (!who) {
    health = worst(health, "amber");
    why = `Nobody owns it. ${why}`;
  }
  const due = dueCheck(x.dueDate, opts.now, t);
  if (due) {
    health = worst(health, due.health);
    why = `${due.why} ${why}`;
  }
  return {
    id: `raid:${x.key}`.toLowerCase(),
    kind: "raid",
    ref: x.key,
    title: x.title,
    url: x.url,
    project: x.project || x.key.split("-")[0],
    sentence: `${m.label}: ${m.meaning.charAt(0).toLowerCase()}${m.meaning.slice(1)}`,
    why,
    waitingOn: who || "Nobody",
    health,
    rawStatus: [x.status, x.priority && `${x.priority} priority`].filter(Boolean).join(" · "),
    priority: x.priority,
    highPriority: high,
    ageDays: days(x.updatedAt, opts.now),
    dueDate: x.dueDate,
    requestedFromMe: false,
  };
}

// ------------------------------------------------------------------ whole snapshot

export type PersonLoad = { name: string; items: Explained[]; red: number; amber: number };
export type ProjectCard = {
  name: string;
  health: Health;
  counts: { tickets: number; prs: number; raid: number };
  attention: number;
  nextDue: { ref: string; date: string } | null;
};
export type Changes = {
  since: string;
  opened: Explained[];
  closed: { ref: string; title: string }[];
  newlyAtRisk: Explained[];
  improved: Explained[];
};
export type Summary = {
  items: Explained[];
  attention: Explained[];
  headline: string;
  counts: Record<Health, number>;
  waitingOn: PersonLoad[];
  projects: ProjectCard[];
};

export function byUrgency(a: Explained, b: Explained) {
  return RANK[a.health] - RANK[b.health] || Number(b.highPriority) - Number(a.highPriority) || b.ageDays - a.ageDays || a.ref.localeCompare(b.ref);
}

export function explainAll(s: Pick<Snapshot, "tickets" | "pullRequests" | "raid">, opts: ExplainOptions): Explained[] {
  return [
    ...s.pullRequests.map((p) => explainPr(p, opts)),
    ...s.tickets.map((t) => explainTicket(t, opts)),
    ...s.raid.map((r) => explainRaid(r, opts)),
  ].sort(byUrgency);
}

export function headline(counts: Record<Health, number>): string {
  const moving = counts.green;
  if (!counts.red && !counts.amber) {
    return moving ? `Nothing needs attention right now. ${plural(moving, "item is", "items are")} moving normally.` : "There is nothing open right now.";
  }
  const parts: string[] = [];
  if (counts.red) parts.push(`${plural(counts.red, "item needs", "items need")} action now`);
  if (counts.amber) parts.push(`${plural(counts.amber, "item is", "items are")} worth watching`);
  return `${parts.join(" and ")}. ${moving ? `${moving} more ${moving === 1 ? "is" : "are"} on track.` : ""}`.trim();
}

export function summarize(s: Pick<Snapshot, "tickets" | "pullRequests" | "raid">, opts: ExplainOptions): Summary {
  const items = explainAll(s, opts);
  const counts: Record<Health, number> = { red: 0, amber: 0, green: 0, grey: 0 };
  for (const i of items) counts[i.health] += 1;

  const people = new Map<string, Explained[]>();
  for (const i of items) {
    if (i.health === "grey") continue;
    people.set(i.waitingOn, [...(people.get(i.waitingOn) ?? []), i]);
  }
  const waitingOn = [...people.entries()]
    .map(([name, its]) => ({ name, items: its, red: its.filter((i) => i.health === "red").length, amber: its.filter((i) => i.health === "amber").length }))
    .sort((a, b) => b.red - a.red || b.amber - a.amber || b.items.length - a.items.length || a.name.localeCompare(b.name));

  const projects = new Map<string, Explained[]>();
  for (const i of items) projects.set(i.project, [...(projects.get(i.project) ?? []), i]);
  const cards: ProjectCard[] = [...projects.entries()]
    .map(([name, its]) => {
      const dues = its.filter((i) => i.dueDate && daysUntil(i.dueDate, opts.now) >= 0).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
      return {
        name,
        health: its.filter((i) => i.health !== "grey").reduce<Health>((h, i) => worst(h, i.health), "green"),
        counts: { tickets: its.filter((i) => i.kind === "ticket").length, prs: its.filter((i) => i.kind === "pr").length, raid: its.filter((i) => i.kind === "raid").length },
        attention: its.filter((i) => i.health === "red" || i.health === "amber").length,
        nextDue: dues[0] ? { ref: dues[0].ref, date: dues[0].dueDate! } : null,
      };
    })
    .sort((a, b) => RANK[a.health] - RANK[b.health] || b.attention - a.attention || a.name.localeCompare(b.name));

  return { items, attention: items.filter((i) => i.health === "red" || i.health === "amber"), headline: headline(counts), counts, waitingOn, projects: cards };
}

// ------------------------------------------------------------------ change tracking

export function toDigest(items: Explained[], generatedAt: string): Digest {
  const out: Digest = { date: generatedAt.slice(0, 10), generatedAt, items: {} };
  for (const i of items) out.items[i.id] = { ref: i.ref, title: i.title, health: i.health, kind: i.kind };
  return out;
}

/** What changed between an earlier digest and the current items. */
export function diffDigest(prev: Digest, items: Explained[]): Changes {
  const now = new Map(items.map((i) => [i.id, i]));
  const atRisk = (h: Health) => h === "red" || h === "amber";
  return {
    since: prev.date,
    opened: items.filter((i) => !prev.items[i.id]),
    closed: Object.entries(prev.items)
      .filter(([id]) => !now.has(id))
      .map(([, d]) => ({ ref: d.ref, title: d.title })),
    newlyAtRisk: items.filter((i) => prev.items[i.id] && atRisk(i.health) && RANK[i.health] < RANK[prev.items[i.id].health]),
    improved: items.filter((i) => prev.items[i.id] && atRisk(prev.items[i.id].health) && RANK[i.health] > RANK[prev.items[i.id].health]),
  };
}
