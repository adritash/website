/**
 * Shared portal types. Type-only on purpose: the plain-language engine imports nothing else,
 * so it runs unchanged in the app and in `node --test`.
 */

export const SNAPSHOT_SCHEMA_VERSION = 2;

export type StatusCategory = "todo" | "in_progress" | "done" | "unknown";
export type ReviewState = "approved" | "changes_requested" | "review_required" | "none" | "unknown";
export type ChecksState = "success" | "failure" | "pending" | "none" | "unknown";
export type RaidType = "risk" | "assumption" | "issue" | "dependency";

export type Ticket = {
  key: string;
  title: string;
  status: string;
  statusCategory: StatusCategory;
  priority: string;
  type: string;
  project: string;
  assignee: string;
  createdAt: string;
  updatedAt: string;
  /** When the ticket entered its current status group (to do / in progress / done). */
  statusSince: string | null;
  dueDate: string | null;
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
  /** People or teams asked to review who have not responded yet. */
  reviewers: string[];
  reviewState: ReviewState;
  checks: ChecksState;
  failingChecks: string[];
};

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

/** Green = moving normally, amber = watch it, red = needs action now, grey = not counted (drafts). */
export type Health = "red" | "amber" | "green" | "grey";

export type Thresholds = {
  /** Days a PR may wait for review before it turns amber / red. */
  reviewAmberDays: number;
  reviewRedDays: number;
  /** Days finished code may sit with nobody asked to review it before it turns amber. */
  noReviewerAmberDays: number;
  /** Days without any update before work in progress turns amber / red. */
  staleAmberDays: number;
  staleRedDays: number;
  /** Days before a due date when an item turns amber. */
  dueSoonDays: number;
};

/** One item, explained for someone who does not use GitHub or Jira. */
export type Explained = {
  id: string;
  kind: "ticket" | "pr" | "raid";
  /** Short reference shown as the link, e.g. "RELAY-12" or "website #42". */
  ref: string;
  title: string;
  url: string;
  project: string;
  /** Plain sentence: what is happening. */
  sentence: string;
  /** Plain sentence: why it has this colour. */
  why: string;
  /** Person (or "Nobody") who has to act next. */
  waitingOn: string;
  health: Health;
  /** The tool's own word, kept small for people who want it. */
  rawStatus: string;
  priority: string;
  highPriority: boolean;
  /** Days since the clock that matters for this item started (opened, last update, etc.). */
  ageDays: number;
  dueDate: string | null;
  requestedFromMe: boolean;
};

export type DigestItem = { ref: string; title: string; health: Health; kind: Explained["kind"] };
export type Digest = { date: string; generatedAt: string; items: Record<string, DigestItem> };
