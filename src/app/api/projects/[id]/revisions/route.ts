import { after } from "next/server";
import { access, need } from "@/lib/auth";
import { col } from "@/lib/db";
import { handle, ok } from "@/lib/http";
import { notify } from "@/lib/integrations";
import type { Revision } from "@/lib/model";
import { ensureMigrated, publishRevision, publishSchema } from "@/lib/revisions";
import { computeDiff } from "@/lib/visualdiff";

type Ctx = { params: Promise<{ id: string }> };

// All versions of the app (compatibility with older CLIs).
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await ensureMigrated(id);
  const a = await access(req, id);
  const snap = await col.revisions().where("projectId", "==", id).get();
  const revisions = snap.docs
    .map((d) => d.data() as Revision)
    .filter((r) => !a.scope || r.reviewId === a.scope)
    .sort((x, y) => y.createdAt - x.createdAt)
    .map((r) => ({ id: r.id, reviewId: r.reviewId, number: r.number, title: r.title, approved: r.approvals.length > 0, createdAt: r.createdAt }));
  return ok({ revisions });
});

// Same route for the agent (Authorization: Bearer vzk_…) and the form (cookie).
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const a = await access(req, id);
  need(a, "publish");
  const input = publishSchema.parse(await req.json());
  const { revision, review, created, carried } = await publishRevision(a, input);
  notify(req, { type: "published", reviewId: review.id, actor: a.author });
  // What changed, compared on the server once the response is out.
  after(() => computeDiff(revision.id).catch((e) => console.error("diff", revision.id, e)));
  const origin = new URL(req.url).origin;
  return ok({
    id: revision.id,
    number: revision.number,
    review: { id: review.id, number: review.number, title: review.title, created },
    url: `${origin}/r/${revision.id}`,
    carried,
  });
});
