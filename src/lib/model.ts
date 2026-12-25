// Vistazo data model.
// App (`projects` collection) → Review (`reviews` collection, like a PR: one change with
// its purpose) → Version (`revisions` collection, v1, v2… inside the review, immutable
// except for verdicts and checks) → Flow → Step → Attachments.
// Comments belong to the REVIEW and carry the list of versions where they are still
// current (revisionIds): they carry over between versions of the same review without
// being duplicated, and the history stays intact.

import type { KindDef, TestKit } from "./kit";

export type Role = "owner" | "editor" | "reviewer";

/** How the app is tested: web (live in the browser), mobile app (QR, deep link, download) or other. */
export type Platform = "web" | "mobile" | "desktop" | "other";

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: number;
}

export interface ChecklistItem {
  id: string;
  title: string;
  description?: string;
  flowKey?: string; // related flow (optional)
}

export interface Project {
  id: string;
  name: string;
  context: string; // permanent project context (markdown)
  checklist: ChecklistItem[];
  members: Record<string, Role>; // userId → role
  memberIds: string[];
  createdAt: number;
  createdBy: string;
  revisionCount: number; // legacy: total versions published
  reviewCount?: number; // missing = data from before reviews existed (migrated automatically)
  platform?: Platform;
  kinds?: KindDef[]; // custom label types for the test kit
  /** Branch PRs merge into (develop, main…): their screens are compared with its baseline. */
  baseBranch?: string;
  /** owner/name of the repository, to show the app as that repo. */
  repo?: string;
  /** The user's "no project" bucket: quick reviews that belong to no repo. */
  loose?: boolean;
}

/** Review: one change or feature with its purpose, like a pull request. */
export interface Review {
  id: string;
  projectId: string;
  number: number; // #1, #2… within the app
  title: string;
  purpose: string; // what changes and why
  testPlan: ChecklistItem[]; // what to test in THIS review (on top of the app's critical flows)
  testData: string; // free-text test notes (never real data)
  testKit?: TestKit; // structured test kit: users, codes to scan, products…
  branch?: string;
  /** Branch it merges into; missing = the app's baseBranch. */
  target?: string;
  prUrl?: string; // link to the PR; with the GitHub integration, Vistazo keeps a comment and a check on it
  github?: GithubSync;
  /** The pull request itself, as the CLI last read it (Vistazo never calls GitHub for this). */
  pr?: PrInfo;
  /** Its code: files changed and the screens they reach. */
  code?: CodeInfo;
  /** Fingerprint of the screenshots of the latest version, so a sync only publishes new ones. */
  digest?: string;
  status: "open" | "closed";
  closedAt?: number;
  closedBy?: Author;
  author: { id: string; name: string }; // responsible user (if an agent publishes, whoever created its key)
  versionCount: number;
  latestRevisionId: string;
  createdAt: number;
  updatedAt: number;
}

export interface PrInfo {
  number: number;
  title: string;
  author: string;
  state: "open" | "merged" | "closed";
  draft?: boolean;
  head: string;
  base: string;
  additions: number;
  deletions: number;
  files: number;
  sha?: string;
}

export interface CodeInfo {
  files: { path: string; additions: number; deletions: number; status: "added" | "removed" | "renamed" | "changed" }[];
  total: number;
  /** "flow/step" → changed files that reach that screen, closest first. */
  screens: Record<string, string[]>;
  /** Screens the code touches that have no screenshot here. `direct`: edited, not just reached. */
  missing: { name: string; path: string; files: string[]; direct?: boolean }[];
  /** Files behind so many screens that they say nothing about one. */
  shared: string[];
}

/** What Vistazo last wrote to the review's pull request (GitHub integration). */
export interface GithubSync {
  repo: string;
  prNumber?: number;
  commentId?: number;
  sha?: string; // commit the status check was set on
  state?: "pending" | "success" | "failure";
  syncedAt: number;
  error?: string;
}

/** Events an app can send out (webhooks). */
export type HookEvent = "published" | "verdict" | "comment" | "closed";

/**
 * Integrations of an app. Kept in their own collection (`integrations`, id = app id) so
 * that nothing that reads the app can leak a secret by mistake. Secrets are sealed
 * (AES-256-GCM, see secretbox.ts) and never leave the server.
 */
export interface Integrations {
  projectId: string;
  github?: {
    repo: string; // owner/name
    token: string; // sealed
    tokenHint: string;
    prComment: boolean; // keep one comment on the PR, edited in place
    statusCheck: boolean; // "vistazo/review" commit status: a merge gate if the repo requires it
    connectedAt: number;
    connectedBy: { id: string; name: string };
  };
  webhooks?: Webhook[];
}

export interface Webhook {
  id: string;
  url: string; // sealed: a Slack/Discord webhook URL is a secret
  host: string;
  format: "slack" | "discord" | "json";
  secret?: string; // sealed; JSON webhooks sign the body with it (X-Vistazo-Signature)
  events: HookEvent[];
  createdAt: number;
  last?: { at: number; ok: boolean; status?: number; error?: string };
}

export interface ShareLink {
  id: string;
  projectId: string;
  reviewId?: string; // if set, the link only opens that review
  tokenHash: string;
  label: string;
  revoked: boolean;
  createdAt: number;
  createdBy: string;
  expiresAt?: number;
}

export interface ApiKey {
  id: string;
  projectId: string;
  keyHash: string;
  prefix: string;
  label: string;
  revoked: boolean;
  createdAt: number;
  createdBy: string;
}

export type AssetKind = "image" | "video" | "artifact";

export interface Asset {
  id: string;
  kind: AssetKind;
  pathname: string; // private blob: p/<projectId>/...
  name: string;
  contentType: string;
  size?: number;
  width?: number;
  height?: number;
  origin: "playwright" | "manual" | "external";
  caption?: string;
  /** Areas that change on their own (dates, counters, generated codes): the diff skips them. */
  ignore?: Zone[];
  /** Text on screen when it was captured (fractions 0..1): lets the diff say what changed in words. */
  texts?: TextNode[];
}

/** One piece of text on a screenshot and where it is. */
export type TextNode = { t: string; x: number; y: number; w: number; h: number };

export interface Step {
  key: string;
  title: string;
  notes?: string;
  url?: string;
  assets: Asset[];
}

export interface Flow {
  key: string;
  title: string;
  description?: string; // plain language: "sign in as a customer, create an order and reach checkout"
  steps: Step[];
}

export interface PreviewLink {
  kind: "web" | "qr" | "deeplink" | "download";
  label: string;
  url: string;
  instructions?: string;
}

export interface Approval {
  userId: string;
  name: string;
  at: number;
  note?: string;
}

/** Result of "Finish review". The latest one per person per version counts. */
export interface Verdict {
  kind: "approve" | "changes" | "comment";
  author: Author;
  at: number;
  note?: string;
}

export interface CheckResult {
  status: "ok" | "fail" | "pending";
  by: string;
  at: number;
  note?: string;
}

export interface Revision {
  id: string;
  projectId: string;
  reviewId: string;
  number: number; // version number WITHIN the review (v1, v2…)
  title: string;
  summary: string; // context for this version (what changes, what to look at)
  liveUrl?: string;
  previews: PreviewLink[];
  flows: Flow[];
  source: "agent" | "form";
  publishedBy: { id: string; name: string; via: "user" | "apikey" };
  createdAt: number;
  previousRevisionId?: string;
  approvals: Approval[]; // derived from verdicts (each user's latest current "approve")
  verdicts?: Verdict[];
  checks: Record<string, CheckResult>; // checklistItemId → result
  meta?: Record<string, string>; // free-form: branch, commit, PR, runtimeVersion…
  /** Screenshots of the base branch (develop, main…) taken the same way: "before this PR". */
  base?: { label: string; flows: Flow[]; auto?: boolean };
  /** What it should look like (Figma, a mock…), same flow/step keys: shown next to "now". */
  design?: { label: string; flows: Flow[] };
  /** Computed by the server after publishing: what changed against `base` (or the previous version). */
  diff?: RevisionDiff;
}

export type ScreenStatus = "changed" | "same" | "new" | "gone" | "error";
/** What changed in one zone: a text that became another, appeared, went away, or the same text (or an icon) that looks different. */
export type Change = { kind: "text" | "added" | "removed" | "look"; from?: string; to?: string; on?: string };
export type Zone = { x: number; y: number; w: number; h: number }; // fractions 0..1 of the "now" screenshot

export interface ScreenDiff {
  key: string; // flow/step
  status: ScreenStatus;
  before?: string; // pathnames, to match the client's pairs
  after?: string;
  zones: Zone[];
  /** What changed in each zone, in words (same order as zones), when the capture carried its text. */
  what?: Change[];
  pct: number;
  note?: string;
  /** Before | after image with the zones marked, generated by the server. */
  marked?: string;
}

export interface RevisionDiff {
  against: "base" | "previous";
  label: string; // develop, v1…
  at: number;
  screens: ScreenDiff[];
  changed: number;
  added: number;
  removed: number;
  same: number;
}

/**
 * What a branch looks like (`baselines` collection, id = app id + branch): the latest
 * screenshot of each screen, from CI captures of that branch, base shots sent with PRs,
 * or approved reviews closed into it. New versions compare with it on their own.
 */
export interface Baseline {
  projectId: string;
  branch: string;
  updatedAt: number;
  screens: Record<string, BaselineScreen>; // "flow/step"
}

export interface BaselineScreen {
  flowKey: string;
  flowTitle: string;
  stepKey: string;
  stepTitle: string;
  asset: Asset;
  at: number;
  from?: { reviewId?: string; reviewNumber?: number; revisionId?: string; how: "ci" | "base-shots" | "review" };
}

/**
 * What a reviewer drew on a screenshot, tied to their comment: a freehand stroke, a box
 * or an arrow. `pts` are flat x,y pairs in fractions 0..1 of the screenshot (a box and
 * an arrow have two points: corner to corner, tail to head).
 */
export interface Mark {
  kind: "pen" | "box" | "arrow";
  pts: number[];
}

export type Anchor =
  | { type: "general" }
  | { type: "step"; flowKey: string; stepKey: string }
  | {
      type: "asset";
      flowKey: string;
      stepKey: string;
      assetId: string;
      pathname?: string; // copy of the attachment, to show the original screenshot when carried over
      before?: boolean; // on the "before" screenshot (base branch or an earlier version), not on this version's
      x: number; // 0..1
      y: number; // 0..1
      t?: number; // seconds (video)
      marks?: Mark[]; // drawn on top of the screenshot
    }
  | {
      type: "live";
      url: string;
      x: number;
      y: number;
      selector?: string;
      text?: string;
      viewport?: { w: number; h: number };
    };

export interface Author {
  kind: "user" | "guest" | "agent";
  id?: string;
  name: string;
}

export interface CommentEvent {
  type: "created" | "reply" | "resolved" | "reopened" | "carried" | "fixed" | "linked" | "kind" | "attached";
  at: number;
  by?: Author;
  revisionId?: string;
  body?: string;
}

export interface Comment {
  id: string;
  projectId: string;
  reviewId: string;
  originRevisionId: string;
  originRevisionNumber: number;
  revisionIds: string[]; // versions where it is still current
  anchor: Anchor;
  body: string;
  author: Author;
  status: "open" | "resolved";
  resolvedAt?: number;
  resolvedBy?: Author;
  resolvedInRevisionId?: string;
  replies: { id: string; body: string; author: Author; at: number }[];
  events: CommentEvent[];
  createdAt: number;
  /** What kind of task it is: lets the list be read like a to-do list. */
  kind?: TaskKind;
  /** Images or files that go with it: the designer's mock-up, a screenshot of the fix… */
  attachments?: Attachment[];
  /** PRs, commits or anything else that goes with the fix. */
  links?: TaskLink[];
  /** The developer says it is fixed (in a version, a PR…); whoever reviews accepts it (resolve) or not (reopen). */
  fix?: { revisionId?: string; revisionNumber?: number; url?: string; by: Author; at: number };
}

export const TASK_KINDS = ["bug", "question", "ux", "change", "idea"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export type TaskLink = { url: string; label?: string; by: Author; at: number };
export type Attachment = { pathname: string; name: string; contentType: string; width?: number; height?: number; caption?: string; by: Author; at: number };

/** To do → fixed (waiting for the reviewer) → done. */
export const taskState = (c: Pick<Comment, "status" | "fix">) => (c.status === "resolved" ? "done" : c.fix ? "fixed" : "todo");
