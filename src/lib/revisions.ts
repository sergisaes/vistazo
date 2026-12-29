import { FieldValue } from "firebase-admin/firestore";
import { nanoid } from "nanoid";
import { z } from "zod";
import type { Access } from "./auth";
import { col, db } from "./db";
import { latestVerdicts, stageLabel, stageOf, type Stage } from "./flow";
import { isFresh, linksOf, type DesignLink } from "./evolution";
import { bad, notFound } from "./http";
import { baseFor, getBaseline, mergeIntoBaseline, targetOf } from "./baselines";
import { distinct, pairs } from "./pairs";
import { kindsSchema, kitSchema, kitSize } from "./kit";
import type { ApiKey, Comment, PrInfo, Project, Review, Revision, ShareLink, User, Verdict } from "./model";

const key = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-_]*$/i, "key: letters, numbers, - and _");

const assetIn = z.object({
  pathname: z.string().min(3).max(400),
  kind: z.enum(["image", "video", "artifact"]),
  name: z.string().max(200),
  contentType: z.string().max(100),
  size: z.number().int().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  origin: z.enum(["playwright", "manual", "external"]).default("manual"),
  caption: z.string().max(500).optional(),
  ignore: z
    .array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) }))
    .max(40)
    .optional(),
  texts: z
    .array(z.object({ t: z.string().max(300), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) }))
    .max(400)
    .optional(),
});

export const httpsUrl = z
  .string()
  .max(2000)
  .url()
  .refine((u) => u.startsWith("https://"), "Must be an https:// link");

export const checklistIn = z
  .array(
    z.object({
      id: z.string().max(40).optional(),
      title: z.string().trim().min(1).max(200),
      description: z.string().max(1000).optional(),
      flowKey: z.string().max(60).optional(),
    }),
  )
  .max(50);

export const withIds = (items: z.infer<typeof checklistIn>) => items.map((c) => ({ ...c, id: c.id || nanoid(8) }));

const flowsIn = z
  .array(
    z.object({
      key,
      title: z.string().min(1).max(160),
      description: z.string().max(4000).optional(),
      steps: z
        .array(
          z.object({
            key,
            title: z.string().min(1).max(160),
            notes: z.string().max(4000).optional(),
            url: z.string().max(2000).optional(),
            assets: z.array(assetIn).max(30).default([]),
          }),
        )
        .max(60),
    }),
  )
  .max(40)
  .default([]);

const repoPath = z.string().min(1).max(400);
export const prInfoIn = z.object({
  number: z.number().int().positive(),
  title: z.string().max(300),
  author: z.string().max(100),
  state: z.enum(["open", "merged", "closed"]),
  draft: z.boolean().optional(),
  head: z.string().max(250),
  base: z.string().max(250),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  sha: z.string().regex(/^[0-9a-f]{7,40}$/i).optional(),
});
export const codeIn = z.object({
  files: z.array(z.object({ path: repoPath, additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(), status: z.enum(["added", "removed", "renamed", "changed"]) })).max(300),
  total: z.number().int().nonnegative(),
  screens: z.record(z.string().max(130), z.array(repoPath).max(20)).refine((x) => Object.keys(x).length <= 400, "Too many screens"),
  missing: z.array(z.object({ name: z.string().max(200), path: repoPath, files: z.array(repoPath).max(5), direct: z.boolean().optional() })).max(40),
  shared: z.array(repoPath).max(40),
});

export const publishSchema = z.object({
  title: z.string().min(1).max(160),
  summary: z.string().max(20000).default(""),
  liveUrl: z.string().url().max(2000).optional().or(z.literal("").transform(() => undefined)),
  previews: z
    .array(
      z.object({
        kind: z.enum(["web", "qr", "deeplink", "download"]),
        label: z.string().max(120),
        url: z
          .string()
          .max(2000)
          .refine((u) => !/^\s*(javascript|data|vbscript|file|blob):/i.test(u), "That kind of link is not allowed"),
        instructions: z.string().max(2000).optional(),
      }),
    )
    .max(10)
    .default([]),
  meta: z.record(z.string(), z.string().max(500)).optional(),
  source: z.enum(["agent", "form"]),
  // Which review this version goes to. Nothing: a new review. With `id`: that review.
  // With `branch`: the open review for that branch, or a new one if there is none.
  review: z
    .object({
      id: z.string().max(40).optional(),
      branch: z.string().trim().max(200).optional(),
      title: z.string().trim().max(160).optional(),
      // The name of a design: its next round goes to the open one with that name, or starts it.
      concept: z.string().trim().min(1).max(160).optional(),
      purpose: z.string().max(20000).optional(),
      testData: z.string().max(4000).optional(),
      testPlan: checklistIn.optional(),
      prUrl: httpsUrl.optional().or(z.literal("").transform(() => undefined)),
      testKit: kitSchema.optional(),
      // Branch it merges into (develop, main…): what it is compared with.
      target: z.string().trim().max(200).optional(),
      pr: prInfoIn.optional(),
      code: codeIn.optional(),
      digest: z.string().max(64).optional(),
    })
    .default({}),
  // App display settings the agent may bring from vistazo.json.
  // Cosmetic only (platform and label kinds): never permissions or people.
  app: z
    .object({
      platform: z.enum(["web", "mobile", "desktop", "other"]).optional(),
      kinds: kindsSchema.optional(),
      baseBranch: z.string().trim().min(1).max(200).optional(),
      repo: z.string().trim().regex(/^[\w.-]+\/[\w.-]+$/).max(200).optional(),
    })
    .optional(),
  base: z.object({ label: z.string().trim().min(1).max(60), flows: flowsIn }).optional(),
  /** What it should look like (Figma…), same flow/step keys: compared side by side, never pixel by pixel. */
  design: z.object({ label: z.string().trim().min(1).max(60), flows: flowsIn }).optional(),
  flows: flowsIn,
});
export type PublishInput = z.infer<typeof publishSchema>;

const prSide = (ri: PublishInput["review"]) => ({ ...(ri.pr ? { pr: ri.pr } : {}), ...(ri.code ? { code: ri.code } : {}), ...(ri.digest ? { digest: ri.digest } : {}) });

const withAssetIds = (flows: PublishInput["flows"]) =>
  flows.map((f) => ({ ...f, steps: f.steps.map((s) => ({ ...s, assets: s.assets.map((x) => ({ ...x, id: nanoid(10) })) })) }));

/** User accountable for what an actor publishes (the agent publishes on behalf of whoever created its key). */
async function responsible(a: Access): Promise<{ id: string; name: string }> {
  if (a.actor.kind === "user") return { id: a.actor.user.id, name: a.actor.user.name };
  if (a.actor.kind === "apikey") {
    const k: ApiKey = a.actor.key;
    const u = await col.users().doc(k.createdBy).get();
    return { id: k.createdBy, name: u.exists ? (u.data() as User).name : "Team" };
  }
  throw bad("Not allowed to publish");
}

/**
 * Data from before reviews existed: each app had loose versions (v1, v2…). They are
 * grouped, once and idempotently, into a review #1 holding those versions. Runs on
 * read, so a new deployment needs no migration script.
 */
export async function ensureMigrated(projectId: string) {
  const pref = col.projects().doc(projectId);
  const snap = await pref.get();
  if (!snap.exists) throw notFound("App not found");
  if ((snap.data() as Project).reviewCount !== undefined) return;

  await db().runTransaction(async (tx) => {
    const p = (await tx.get(pref)).data() as Project;
    if (p.reviewCount !== undefined) return;
    const revSnap = await tx.get(col.revisions().where("projectId", "==", projectId));
    const comSnap = await tx.get(col.comments().where("projectId", "==", projectId));
    const revs = revSnap.docs.map((d) => d.data() as Revision).filter((r) => !r.reviewId).sort((a, b) => a.number - b.number);
    if (!revs.length) {
      tx.update(pref, { reviewCount: 0 });
      return;
    }
    const first = revs[0], last = revs[revs.length - 1];
    let author = { id: first.publishedBy.id, name: first.publishedBy.name };
    if (first.publishedBy.via === "apikey") {
      const k = await tx.get(col.keys().doc(first.publishedBy.id));
      const uid = k.exists ? (k.data() as ApiKey).createdBy : p.createdBy;
      const u = await tx.get(col.users().doc(uid));
      author = { id: uid, name: u.exists ? (u.data() as User).name : first.publishedBy.name };
    }
    const meta = { ...(first.meta ?? {}), ...(last.meta ?? {}) };
    const pr = meta.pr || meta.PR || "";
    const review: Review = {
      id: nanoid(12),
      projectId,
      number: 1,
      title: first.title.replace(/\s*\([^)]*\)\s*$/, "") || first.title,
      purpose: first.summary,
      testPlan: [],
      testData: "",
      branch: meta.rama || meta.branch || undefined,
      prUrl: /^https:\/\//.test(pr) ? pr : undefined,
      status: "open",
      author,
      versionCount: revs.length,
      latestRevisionId: last.id,
      createdAt: first.createdAt,
      updatedAt: last.createdAt,
    };
    tx.set(col.reviews().doc(review.id), review);
    for (const r of revs)
      tx.update(col.revisions().doc(r.id), {
        reviewId: review.id,
        verdicts: (r.verdicts ?? r.approvals.map((x) => ({ kind: "approve", author: { kind: "user", id: x.userId, name: x.name }, at: x.at, note: x.note }))) as Verdict[],
      });
    for (const c of comSnap.docs) if (!(c.data() as Comment).reviewId) tx.update(c.ref, { reviewId: review.id });
    tx.update(pref, { reviewCount: 1 });
  });
}

/**
 * Publishes a version. It is the ONLY path: used by the agent (CLI/MCP with an API
 * key) and by the form, so the result is identical either way. Carries over to the
 * new version the open comments OF THAT REVIEW (not of others).
 */
export async function publishRevision(a: Access, input: PublishInput) {
  const projectId = a.project.id;
  await ensureMigrated(projectId);
  for (const f of [...input.flows, ...(input.base?.flows ?? []), ...(input.design?.flows ?? [])])
    for (const s of f.steps)
      for (const as of s.assets)
        if (!as.pathname.startsWith(`p/${projectId}/`)) throw bad(`Attachment outside this app: ${as.name}`);
  const keys = new Set<string>();
  for (const f of input.flows) {
    if (keys.has(f.key)) throw bad(`Repeated flow: ${f.key}`);
    keys.add(f.key);
  }

  const who = await responsible(a);
  const ri = input.review;
  const id = nanoid(12);
  // No "before" sent: the screens as they are on the branch this merges into (its baseline).
  let autoBase: Revision["base"];
  const target = ri.target || input.meta?.base || input.meta?.target;
  if (!input.base?.flows.length) {
    const p0 = (await col.projects().doc(projectId).get()).data() as Project;
    const prior = ri.id ? await getReview(ri.id) : null;
    const branch = await targetOf({ ...p0, ...(input.app?.baseBranch ? { baseBranch: input.app.baseBranch } : {}) }, prior, target);
    const bl = branch && branch !== ri.branch ? await getBaseline(projectId, branch) : null;
    const flows = bl ? baseFor(bl, input.flows) : [];
    if (bl && flows.length) autoBase = { label: bl.branch, flows, auto: true };
  }
  const now = Date.now();
  const projRef = col.projects().doc(projectId);

  const { revision, review, created } = await db().runTransaction(async (tx) => {
    const p = (await tx.get(projRef)).data() as Project;
    let rv: Review | null = null;
    if (ri.id) {
      const s = await tx.get(col.reviews().doc(ri.id));
      if (!s.exists || (s.data() as Review).projectId !== projectId) throw notFound("That review does not exist in this app");
      rv = s.data() as Review;
    } else if (ri.branch) {
      const s = await tx.get(col.reviews().where("projectId", "==", projectId).where("branch", "==", ri.branch));
      rv = s.docs.map((d) => d.data() as Review).filter((r) => r.status === "open").sort((x, y) => y.updatedAt - x.updatedAt)[0] ?? null;
    }
    // A concept: rounds of the same design, with or without code behind them.
    if (!rv && !ri.id && (ri.concept || ri.prUrl)) {
      const s = await tx.get(col.reviews().where("projectId", "==", projectId).where("status", "==", "open"));
      const same = (t?: string) => t?.trim().toLowerCase();
      rv =
        s.docs
          .map((d) => d.data() as Review)
          .filter((r) => (ri.concept ? same(r.title) === same(ri.concept) : !r.branch && r.prUrl === ri.prUrl))
          .sort((x, y) => y.updatedAt - x.updatedAt)[0] ?? null;
    }
    const isNew = !rv;
    const version = (rv?.versionCount ?? 0) + 1;
    const rev: Revision = {
      id,
      projectId,
      reviewId: rv?.id ?? nanoid(12),
      number: version,
      title: input.title,
      summary: input.summary,
      liveUrl: input.liveUrl,
      previews: input.previews,
      meta: input.meta,
      source: input.source,
      flows: withAssetIds(input.flows),
      ...(input.base?.flows.length ? { base: { label: input.base.label, flows: withAssetIds(input.base.flows) } } : autoBase ? { base: autoBase } : {}),
      ...(input.design?.flows.length ? { design: { label: input.design.label, flows: withAssetIds(input.design.flows) } } : {}),
      publishedBy: { id: a.author.id ?? "", name: a.author.name, via: a.actor.kind === "apikey" ? "apikey" : "user" },
      createdAt: now,
      previousRevisionId: rv?.latestRevisionId,
      approvals: [],
      verdicts: [],
      checks: {},
    };
    if (isNew) {
      rv = {
        id: rev.reviewId,
        projectId,
        number: (p.reviewCount ?? 0) + 1,
        title: ri.concept || ri.title || input.title,
        // The first note of a concept is about its v1, not about the whole.
        purpose: ri.purpose ?? (ri.concept ? "" : input.summary),
        testPlan: withIds(ri.testPlan ?? []),
        testData: ri.testData ?? "",
        ...(ri.testKit ? { testKit: ri.testKit } : {}),
        branch: ri.branch || undefined,
        ...(target ? { target } : {}),
        prUrl: ri.prUrl,
        ...prSide(ri),
        status: "open",
        author: who,
        versionCount: 1,
        latestRevisionId: id,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(col.reviews().doc(rv.id), rv);
      tx.update(projRef, { reviewCount: rv.number, revisionCount: (p.revisionCount ?? 0) + 1 });
    } else {
      const upd: Partial<Review> = { versionCount: version, latestRevisionId: id, updatedAt: now, status: "open" };
      if (ri.prUrl) upd.prUrl = ri.prUrl;
      if (ri.branch && !rv!.branch) upd.branch = ri.branch;
      if (ri.testData !== undefined) upd.testData = ri.testData;
      if (ri.testKit) upd.testKit = ri.testKit;
      if (ri.purpose !== undefined) upd.purpose = ri.purpose;
      if (ri.testPlan) upd.testPlan = withIds(ri.testPlan);
      if (target) upd.target = target;
      Object.assign(upd, prSide(ri));
      tx.update(col.reviews().doc(rv!.id), { ...upd, closedAt: FieldValue.delete(), closedBy: FieldValue.delete() });
      Object.assign(rv!, upd);
      tx.update(projRef, { revisionCount: (p.revisionCount ?? 0) + 1 });
    }
    const look = Object.fromEntries(Object.entries(input.app ?? {}).filter(([, v]) => v !== undefined));
    if (Object.keys(look).length) tx.update(projRef, look);
    tx.set(col.revisions().doc(id), rev);
    return { revision: rev, review: rv!, created: isNew };
  });

  // Base shots are the base branch as it is now: they feed its baseline.
  if (revision.base && !revision.base.auto)
    await mergeIntoBaseline(projectId, revision.base.label, revision.base.flows, { how: "base-shots", reviewId: review.id, reviewNumber: review.number, revisionId: id }, now);

  // Carry-over: the open comments of THIS review stay in force on the new version.
  let carried = 0;
  if (!created) {
    const open = await col.comments().where("reviewId", "==", review.id).where("status", "==", "open").get();
    const batch = db().batch();
    for (const d of open.docs)
      batch.update(d.ref, {
        revisionIds: FieldValue.arrayUnion(id),
        events: FieldValue.arrayUnion({ type: "carried", at: now, revisionId: id }),
      });
    await batch.commit();
    carried = open.size;
  }
  return { revision, review, created, carried };
}

export async function getRevision(id: string) {
  const s = await col.revisions().doc(id).get();
  return s.exists ? (s.data() as Revision) : null;
}

export async function getReview(id: string) {
  const s = await col.reviews().doc(id).get();
  return s.exists ? (s.data() as Review) : null;
}

export async function commentsFor(revisionId: string) {
  const snap = await col.comments().where("revisionIds", "array-contains", revisionId).get();
  return snap.docs.map((d) => d.data() as Comment).sort((x, y) => x.createdAt - y.createdAt);
}

/** Can anyone besides the owning team review it? */
export function isShared(project: Project, review: Review, links: ShareLink[]) {
  const now = Date.now();
  const others = Object.keys(project.members).some((uid) => uid !== review.author.id);
  const guests = links.some((l) => l.reviewId === review.id && !l.revoked && (!l.expiresAt || l.expiresAt > now));
  return others || guests;
}

export interface ReviewSummary {
  id: string;
  number: number;
  title: string;
  status: "open" | "closed";
  stage: Stage;
  stageLabel: string;
  version: number;
  latestRevisionId: string;
  branch?: string;
  prUrl?: string;
  pr?: PrInfo;
  digest?: string;
  /** A pull request that touches screens and has nothing to look at yet. */
  waiting?: boolean;
  /** Screens its code edits that have no screenshot. */
  missing?: number;
  author: { id: string; name: string };
  open: number;
  approvals: string[];
  updatedAt: number;
  submittedBy: string[]; // ids of people who already finished their review of the latest version
  verdicts: { kind: Verdict["kind"]; name: string; authorKind: string }[];
  screens: number;
  /** Where the latest design opens (an artifact, Figma…). */
  links: DesignLink[];
  /** Screenshots of the latest version for a glance in lists: what changed first. */
  thumbs: { pathname: string; portrait?: boolean; status?: "changed" | "new" | "same" }[];
  /** What changed against the base, from the automatic diff. */
  diff?: { label: string; changed: number; added: number; removed: number };
  target?: string;
  tested: number;
  toTest: number;
  kit: number;
  createdAt: number;
}

/** Changed screens, each one once: the same numbers the review shows. */
export function changeCounts(rev: Revision) {
  const d = rev.diff!;
  const once = rev.base?.flows.length ? new Set(distinct(pairs(rev.base, rev, !rev.base.auto)).map((p) => p.key)) : null;
  const n = (st: string) => d.screens.filter((s) => s.status === st && (!once || once.has(s.key))).length;
  return { changed: n("changed"), added: n("new"), removed: n("gone") };
}

function thumbsOf(rev?: Revision): ReviewSummary["thumbs"] {
  if (!rev) return [];
  const status = new Map((rev.diff?.screens ?? []).map((s) => [s.after, s.status]));
  const rank = (st?: string) => (st === "changed" ? 0 : st === "new" ? 1 : 2);
  return rev.flows
    .flatMap((f) => f.steps.map((st) => st.assets.find((a) => a.kind === "image")))
    .filter((a) => !!a)
    .map((a) => ({ a, st: status.get(a.pathname) }))
    .sort((x, y) => rank(x.st) - rank(y.st))
    .slice(0, 4)
    .map(({ a, st }) => ({
      pathname: a.pathname,
      portrait: a.width && a.height ? a.height / a.width > 1.3 : undefined,
      ...(st === "changed" || st === "new" || st === "same" ? { status: st } : {}),
    }));
}

/** Summary of an app's reviews (state computed on the latest version). */
export async function summarizeReviews(projectId: string, projectChecklist?: number): Promise<ReviewSummary[]> {
  const [rs, cs] = await Promise.all([
    col.reviews().where("projectId", "==", projectId).get(),
    col.comments().where("projectId", "==", projectId).where("status", "==", "open").get(),
  ]);
  const reviews = rs.docs.map((d) => d.data() as Review);
  if (!reviews.length) return [];
  const latest = await db().getAll(...reviews.map((r) => col.revisions().doc(r.latestRevisionId)));
  const byId = new Map(latest.filter((s) => s.exists).map((s) => [s.id, s.data() as Revision]));
  const open = cs.docs.map((d) => d.data() as Comment);
  return reviews
    .map((r) => {
      const rev = byId.get(r.latestRevisionId);
      const here = open.filter((c) => rev && c.revisionIds.includes(rev.id));
      const input = {
        status: r.status,
        version: r.versionCount,
        verdicts: rev?.verdicts ?? [],
        openComments: here.length,
        openHere: here.filter((c) => rev && isFresh(c, rev)).length,
      };
      const stage = stageOf(input);
      return {
        id: r.id,
        number: r.number,
        title: r.title,
        status: r.status,
        stage,
        stageLabel: stageLabel(stage, input),
        version: r.versionCount,
        latestRevisionId: r.latestRevisionId,
        branch: r.branch,
        prUrl: r.prUrl,
        ...(r.pr ? { pr: r.pr } : {}),
        ...(r.digest ? { digest: r.digest } : {}),
        ...(r.code ? { missing: r.code.missing.filter((m) => m.direct).length } : {}),
        ...(r.code && rev && !rev.liveUrl && !rev.previews?.length && !rev.flows.some((f) => f.steps.some((x) => x.assets.length)) ? { waiting: true } : {}),
        author: r.author,
        open: here.length,
        approvals: rev?.approvals.map((a) => a.name) ?? [],
        updatedAt: r.updatedAt,
        submittedBy: latestVerdicts(rev?.verdicts).map((v) => v.author.id ?? ""),
        verdicts: latestVerdicts(rev?.verdicts).map((v) => ({ kind: v.kind, name: v.author.name, authorKind: v.author.kind })),
        screens: rev ? rev.flows.reduce((n, f) => n + f.steps.length, 0) : 0,
        links: rev ? linksOf(rev) : [],
        thumbs: thumbsOf(rev),
        ...(rev?.diff ? { diff: { label: rev.diff.label, ...changeCounts(rev) } } : {}),
        ...(r.target ? { target: r.target } : {}),
        tested: rev ? Object.values(rev.checks ?? {}).filter((c) => c.status === "ok").length : 0,
        toTest: (r.testPlan?.length ?? 0) + (projectChecklist ?? 0),
        kit: kitSize(r.testKit),
        createdAt: r.createdAt,
      };
    })
    .sort((a, b) => (a.status === b.status ? b.updatedAt - a.updatedAt : a.status === "open" ? -1 : 1));
}

export { screenChecks } from "./checks";
