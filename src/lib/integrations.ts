// Integrations: what Vistazo tells the outside world when something happens in a review.
//
// - GitHub: one comment on the review's pull request, edited in place on every change,
//   and a "vistazo/review" commit status on the PR head (pending → success / failure).
//   If the repo makes that status required, an approved review becomes a merge gate.
// - Webhooks: Slack, Discord or signed JSON, per event.
//
// Everything here runs AFTER the response (next/server `after`): a slow or broken
// integration never blocks or fails a review. Errors are stored so Settings can show them.
//
// What goes out: titles, states, counts, names and links. Never screenshots, and never
// comment text to GitHub (a public repo would publish it). Comment excerpts only go to
// chat webhooks, escaped, and to JSON webhooks inside an explicit `untrusted` field.

import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { FieldValue } from "firebase-admin/firestore";
import { after } from "next/server";
import { isFresh } from "./evolution";
import { col } from "./db";
import { latestVerdicts, stageLabel, stageOf, type Stage } from "./flow";
import type { Author, Comment, GithubSync, HookEvent, Integrations, Project, Review, Revision, Webhook } from "./model";
import { open } from "./secretbox";

const GITHUB_API = () => (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
export const STATUS_CONTEXT = "vistazo/review";

export async function getIntegrations(projectId: string): Promise<Integrations | null> {
  const s = await col.integrations().doc(projectId).get();
  return s.exists ? (s.data() as Integrations) : null;
}

// ---------- Review state, computed the same way as everywhere else (flow.ts) ----------

export interface ReviewState {
  review: Review;
  revision: Revision;
  stage: Stage;
  label: string;
  open: number;
  verdicts: { kind: "approve" | "changes" | "comment"; name: string }[];
  screens: number;
}

export async function reviewState(reviewId: string): Promise<ReviewState | null> {
  const rs = await col.reviews().doc(reviewId).get();
  if (!rs.exists) return null;
  const review = rs.data() as Review;
  const vs = await col.revisions().doc(review.latestRevisionId).get();
  if (!vs.exists) return null;
  const revision = vs.data() as Revision;
  const cs = await col.comments().where("revisionIds", "array-contains", revision.id).get();
  const open = cs.docs.map((d) => d.data() as Comment).filter((c) => c.status === "open");
  const input = {
    status: review.status,
    version: review.versionCount,
    verdicts: revision.verdicts ?? [],
    openComments: open.length,
    openHere: open.filter((c) => isFresh(c, revision)).length,
  };
  const stage = stageOf(input);
  return {
    review,
    revision,
    stage,
    label: stageLabel(stage, input),
    open: open.length,
    verdicts: latestVerdicts(revision.verdicts).map((v) => ({ kind: v.kind, name: v.author.name })),
    screens: revision.flows.reduce((n, f) => n + f.steps.length, 0),
  };
}

// ---------- Event entry point ----------

export interface ReviewEvent {
  type: HookEvent | "updated";
  reviewId: string;
  origin: string; // public base URL of this Vistazo, for links
  actor?: Author;
  /** Third-party text (a comment): only for chat/JSON webhooks, never for GitHub. */
  excerpt?: string;
  where?: string; // "Checkout > Pay", "Live, /cart"
  verdict?: "approve" | "changes" | "comment";
}

/** Runs every integration of the review's app. Never throws. */
export async function dispatch(e: ReviewEvent) {
  try {
    const st = await reviewState(e.reviewId);
    if (!st) return;
    const integ = await getIntegrations(st.review.projectId);
    if (!integ) return;
    const project = (await col.projects().doc(st.review.projectId).get()).data() as Project;
    await Promise.all([
      integ.github ? syncGithub(integ, st, e.origin).catch((err) => recordGithub(st.review, integ.github!.repo, { error: msg(err) })) : null,
      e.type !== "updated" ? sendHooks(integ, project, st, e) : null,
    ]);
  } catch (err) {
    console.error("integrations", err);
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const reviewUrl = (origin: string, r: Revision) => `${origin}/r/${r.id}`;

// ---------- GitHub ----------

export class GithubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function gh<T = unknown>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(GITHUB_API() + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "vistazo",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new GithubError(res.status, `GitHub ${res.status}: ${data.message ?? res.statusText}`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

/** owner/name and number from a PR link, only if it belongs to the connected repo. */
export function prOf(url: string | undefined, repo: string) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i.exec(url ?? "");
  if (!m || m[1].toLowerCase() !== repo.toLowerCase()) return null;
  return Number(m[2]);
}

export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

async function recordGithub(review: Review, repo: string, patch: Partial<GithubSync>) {
  const next: GithubSync = { ...(review.github ?? { repo }), repo, syncedAt: Date.now(), ...patch };
  if (!patch.error) delete next.error;
  await col.reviews().doc(review.id).update({ github: next });
}

/** What the commit status says for each state of the review. */
export function statusFor(st: Pick<ReviewState, "stage" | "label" | "review" | "verdicts">, stale?: string): { state: "pending" | "success" | "failure"; description: string } {
  if (stale) return { state: "pending", description: stale };
  const v = st.review.versionCount;
  switch (st.stage) {
    case "approved": {
      const who = st.verdicts.filter((x) => x.kind === "approve").map((x) => x.name);
      return { state: "success", description: `v${v} approved${who.length ? ` by ${who.join(", ")}` : ""}` };
    }
    case "changes":
      return { state: "failure", description: `Changes requested on v${v}` };
    case "feedback":
      return { state: "pending", description: `v${v} has comments to address` };
    case "closed":
      return { state: "pending", description: "Review closed without approval" };
    default:
      return { state: "pending", description: `Waiting for v${v} to be reviewed` };
  }
}

const VERDICT_WORD = { approve: "approved", changes: "requested changes", comment: "commented" } as const;

/** The PR comment. Only team-controlled text and numbers: no comment bodies. */
export function renderPrComment(st: ReviewState, origin: string, stale?: string) {
  const r = st.revision;
  const url = reviewUrl(origin, r);
  const lines = [
    `<!-- vistazo:review:${st.review.id} -->`,
    `### Vistazo review #${st.review.number}: ${mdEscape(st.review.title)}`,
    "",
    `**${st.label}** · v${r.number} · ${st.screens} ${st.screens === 1 ? "screen" : "screens"} · ${st.open} open ${st.open === 1 ? "comment" : "comments"}`,
  ];
  if (stale) lines.push("", `> ${stale}`);
  if (st.verdicts.length) lines.push("", st.verdicts.map((v) => `- ${mdEscape(v.name)} ${VERDICT_WORD[v.kind]}`).join("\n"));
  const links = [`[Open the review](${url})`];
  if (r.number > 1) links.push(`[What changed since v${r.number - 1}](${url}?review=changes)`);
  if (r.liveUrl) links.push(`[Try it live](${r.liveUrl})`);
  else if (r.previews.some((p) => p.kind === "qr")) links.push(`[Open on your phone](${url}?review=live)`);
  lines.push("", links.join(" · "));
  lines.push("", `<sub>Updated by Vistazo on every version, comment and verdict. Comments live in Vistazo, not here.</sub>`);
  return lines.join("\n");
}

const mdEscape = (s: string) => s.replace(/[<>\[\]()`*_|]/g, (c) => `\\${c}`).replace(/\s+/g, " ").slice(0, 160);

async function syncGithub(integ: Integrations, st: ReviewState, origin: string) {
  const g = integ.github!;
  const token = open(g.token);
  if (!token) throw new Error("The GitHub token can't be read (was the encryption key rotated?). Connect GitHub again.");
  const review = st.review;
  let pr = prOf(review.prUrl, g.repo);

  // No PR link yet: find the open PR for the review's branch.
  if (!pr && review.branch && !review.prUrl) {
    const owner = g.repo.split("/")[0];
    const found = await gh<{ number: number; html_url: string }[]>(token, "GET", `/repos/${g.repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${review.branch}`)}`);
    if (found[0]) {
      pr = found[0].number;
      await col.reviews().doc(review.id).update({ prUrl: found[0].html_url });
    }
  }

  let sha = st.revision.meta?.commit;
  let stale: string | undefined;
  if (pr) {
    const pull = await gh<{ head: { sha: string }; state: string }>(token, "GET", `/repos/${g.repo}/pulls/${pr}`);
    const head = pull.head.sha;
    if (sha && !head.startsWith(sha) && !sha.startsWith(head))
      stale = `New commits after v${st.revision.number}: publish a new version to review them.`;
    sha = head;
  }

  const out: Partial<GithubSync> = { prNumber: pr ?? undefined };
  if (g.statusCheck && sha && /^[0-9a-f]{7,40}$/i.test(sha)) {
    const s = statusFor(st, stale);
    await gh(token, "POST", `/repos/${g.repo}/statuses/${sha}`, {
      state: s.state,
      description: s.description.slice(0, 140),
      context: STATUS_CONTEXT,
      target_url: reviewUrl(origin, st.revision),
    });
    out.sha = sha;
    out.state = s.state;
  }
  if (g.prComment && pr) {
    const body = renderPrComment(st, origin, stale);
    let id = review.github?.repo === g.repo ? review.github?.commentId : undefined;
    if (id) {
      try {
        await gh(token, "PATCH", `/repos/${g.repo}/issues/comments/${id}`, { body });
      } catch (e) {
        if (!(e instanceof GithubError && e.status === 404)) throw e;
        id = undefined; // deleted by someone: write it again
      }
    }
    if (!id) id = (await gh<{ id: number }>(token, "POST", `/repos/${g.repo}/issues/${pr}/comments`, { body })).id;
    out.commentId = id;
  }
  await recordGithub(review, g.repo, out);
}

// ---------- Webhooks ----------

const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:/i];

/** Webhook URLs: https only, and never to private or local addresses (SSRF). */
export async function checkHookUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "That is not a valid link";
  }
  // Local development and tests only: lets a webhook point at a receiver on this machine.
  if (process.env.NODE_ENV !== "production" && process.env.VISTAZO_DEV_ALLOW_LOCAL_HOOKS === "1") return null;
  if (u.protocol !== "https:") return "The webhook must be an https:// link";
  if (u.username || u.password) return "No credentials in the link";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return "Local addresses are not allowed";
  const ips = isIP(host) ? [host] : await lookup(host, { all: true }).then((r) => r.map((x) => x.address)).catch(() => null);
  if (!ips?.length) return "That host can't be found";
  if (ips.some((ip) => PRIVATE.some((re) => re.test(ip)))) return "Private network addresses are not allowed";
  return null;
}

const EVENT_TEXT: Record<HookEvent, string> = { published: "published", verdict: "finished a review of", comment: "commented on", closed: "closed" };

/** Slack mrkdwn: escape the three control characters so third-party text can't make links or mentions. */
const slackEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const short = (s = "", n = 280) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replace(/\s+/g, " ").trim();

export function hookPayload(h: Pick<Webhook, "format">, project: Pick<Project, "id" | "name">, st: ReviewState, e: ReviewEvent) {
  const url = reviewUrl(e.origin, st.revision);
  const who = e.actor?.name ?? "Someone";
  const what =
    e.type === "published"
      ? `v${st.revision.number}`
      : e.type === "verdict"
        ? `v${st.revision.number} (${e.verdict === "approve" ? "approved" : e.verdict === "changes" ? "changes requested" : "comments"})`
        : "";
  const title = `#${st.review.number} ${short(st.review.title, 120)}`;
  if (h.format === "json")
    return {
      event: e.type,
      at: Date.now(),
      app: { id: project.id, name: project.name },
      review: { id: st.review.id, number: st.review.number, title: st.review.title, url, stage: st.stage, state: st.label, version: st.revision.number, branch: st.review.branch ?? null, prUrl: st.review.prUrl ?? null, openComments: st.open },
      actor: e.actor ? { kind: e.actor.kind, name: e.actor.name } : null,
      ...(e.excerpt ? { untrusted: { comment: short(e.excerpt, 1000), where: e.where ?? null } } : {}),
    };
  const verb = EVENT_TEXT[e.type as HookEvent];
  if (h.format === "discord") {
    const text = `**${short(who, 60)}** ${verb} [${title}](${url})${what ? ` ${what}` : ""} · ${st.label}${e.excerpt ? `\n> ${short(e.excerpt)}` : ""}`;
    return { content: text.slice(0, 1900), allowed_mentions: { parse: [] } };
  }
  const text = `*${slackEsc(short(who, 60))}* ${verb} <${url}|${slackEsc(title)}>${what ? ` ${slackEsc(what)}` : ""} · ${slackEsc(st.label)} · ${slackEsc(project.name)}${e.excerpt ? `\n>${slackEsc(short(e.excerpt))}` : ""}`;
  return { text };
}

export async function sendHook(h: Webhook, payload: unknown) {
  const url = open(h.url);
  if (!url) return { ok: false, error: "The webhook link can't be read (was the encryption key rotated?)" };
  const bad = await checkHookUrl(url);
  if (bad) return { ok: false, error: bad };
  const body = JSON.stringify(payload);
  const secret = h.secret ? open(h.secret) : null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "vistazo",
        ...(secret ? { "x-vistazo-signature": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } : {}),
      },
      body,
      redirect: "error", // a redirect could point inside the network
      signal: AbortSignal.timeout(8000),
    });
    return { ok: res.ok, status: res.status, ...(res.ok ? {} : { error: `Answered ${res.status}` }) };
  } catch (e) {
    return { ok: false, error: msg(e) };
  }
}

async function sendHooks(integ: Integrations, project: Project, st: ReviewState, e: ReviewEvent) {
  const hooks = (integ.webhooks ?? []).filter((h) => h.events.includes(e.type as HookEvent));
  if (!hooks.length) return;
  const results = await Promise.all(hooks.map((h) => sendHook(h, hookPayload(h, project, st, e))));
  // Store the last result of each hook (re-read to avoid overwriting a concurrent edit).
  const ref = col.integrations().doc(project.id);
  const fresh = ((await ref.get()).data() as Integrations | undefined)?.webhooks ?? [];
  const at = Date.now();
  await ref.update({
    webhooks: fresh.map((h) => {
      const i = hooks.findIndex((x) => x.id === h.id);
      return i < 0 ? h : { ...h, last: { at, ok: results[i].ok, ...("status" in results[i] && results[i].status ? { status: results[i].status } : {}), ...(results[i].error ? { error: results[i].error } : {}) } };
    }),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/** Schedules the integrations for after the response: never slows down or breaks the request. */
export function notify(req: Request, e: Omit<ReviewEvent, "origin">) {
  const origin = originOf(req);
  after(() => dispatch({ ...e, origin }));
}

/** Public base URL for links that leave Vistazo. */
export function originOf(req: Request) {
  return (process.env.VISTAZO_PUBLIC_URL || new URL(req.url).origin).replace(/\/$/, "");
}
