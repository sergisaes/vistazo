import { z } from "zod";
import { need } from "@/lib/auth";
import { mergeIntoBaseline, targetOf } from "@/lib/baselines";
import { col } from "@/lib/db";
import { handle, ok } from "@/lib/http";
import { notify } from "@/lib/integrations";
import type { Revision } from "@/lib/model";
import { reviewAccess } from "@/lib/revaccess";
import { kitSchema } from "@/lib/kit";
import { checklistIn, codeIn, httpsUrl, prInfoIn, withIds } from "@/lib/revisions";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { review } = await reviewAccess(req, id);
  const vs = await col.revisions().where("reviewId", "==", id).get();
  const versions = vs.docs
    .map((d) => d.data() as Revision)
    .sort((a, b) => b.number - a.number)
    .map((r) => ({ id: r.id, number: r.number, title: r.title, createdAt: r.createdAt }));
  return ok({ review, versions });
});

// Edit the review (owner or editor). With the GitHub integration, a change here
// (closing it, a new PR link) refreshes the PR comment and check.
const patch = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  purpose: z.string().max(20000).optional(),
  testData: z.string().max(4000).optional(),
  testPlan: checklistIn.optional(),
  testKit: kitSchema.nullable().optional(),
  branch: z.string().trim().max(200).optional(),
  target: z.string().trim().max(200).optional(),
  prUrl: httpsUrl.optional().or(z.literal("")),
  status: z.enum(["open", "closed"]).optional(),
  // What the CLI read of the pull request: its state and its code.
  pr: prInfoIn.optional(),
  code: codeIn.optional(),
});

export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { a, review } = await reviewAccess(req, id);
  need(a, "publish");
  const b = patch.parse(await req.json());
  // Following the PR is not news: it does not move the review to the top of the list.
  const follow = Object.keys(b).every((k) => k === "pr" || k === "code");
  const upd: Record<string, unknown> = follow ? {} : { updatedAt: Date.now() };
  if (b.pr) upd.pr = b.pr;
  if (b.code) upd.code = b.code;
  for (const k of ["title", "purpose", "testData", "branch", "target"] as const) if (b[k] !== undefined) upd[k] = b[k];
  if (b.prUrl !== undefined) upd.prUrl = b.prUrl || null;
  if (b.testPlan) upd.testPlan = withIds(b.testPlan);
  if (b.testKit !== undefined) upd.testKit = b.testKit ?? null;
  if (b.status === "closed") Object.assign(upd, { status: "closed", closedAt: Date.now(), closedBy: a.author });
  if (b.status === "open") Object.assign(upd, { status: "open", closedAt: null, closedBy: null });
  if (Object.keys(upd).length) await col.reviews().doc(id).update(upd);
  if (follow) return ok({ ok: true });
  // Closed with its latest version approved: it is what the target branch looks like now.
  if (b.status === "closed" && review.status !== "closed") {
    const rev = (await col.revisions().doc(review.latestRevisionId).get()).data() as Revision | undefined;
    const branch = rev?.approvals.length ? await targetOf(a.project, review, rev.meta?.base) : null;
    if (rev && branch) await mergeIntoBaseline(review.projectId, branch, rev.flows, { how: "review", reviewId: review.id, reviewNumber: review.number, revisionId: rev.id });
  }
  notify(req, { type: b.status === "closed" ? "closed" : "updated", reviewId: id, actor: a.author });
  return ok({ ok: true });
});
