import { col, db } from "@/lib/db";
import { forbidden, handle, ok } from "@/lib/http";
import type { Asset, Review, Revision } from "@/lib/model";
import { reviewAccess } from "@/lib/revaccess";

type Ctx = { params: Promise<{ id: string }> };

/**
 * "How it looked before this review": for each screen of the review's version, the most
 * recent screenshot of the same screen (same flow and step keys) in a CLOSED review of
 * the app, the closest thing to what is on the main branch. Screens nobody captured
 * before are simply missing. Guests only see their own review, so they don't get this.
 */
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { review, a } = await reviewAccess(req, id);
  if (a.scope) throw forbidden("Guest links only open this review");
  const revId = new URL(req.url).searchParams.get("revision") || review.latestRevisionId;
  const cur = (await col.revisions().doc(revId).get()).data() as Revision | undefined;
  if (!cur || cur.reviewId !== review.id) throw forbidden("That version is not part of this review");

  const closed = (await col.reviews().where("projectId", "==", review.projectId).where("status", "==", "closed").get()).docs
    .map((d) => d.data() as Review)
    .filter((r) => r.id !== review.id)
    .sort((x, y) => (y.closedAt ?? y.updatedAt) - (x.closedAt ?? x.updatedAt))
    .slice(0, 30);
  const latest = closed.length ? await db().getAll(...closed.map((r) => col.revisions().doc(r.latestRevisionId))) : [];
  const revs = latest.filter((s) => s.exists).map((s) => s.data() as Revision);

  const img = (assets: Asset[] = []) => assets.find((x) => x.kind === "image");
  const flows = cur.flows
    .map((f) => ({
      key: f.key,
      title: f.title,
      steps: f.steps.flatMap((s) => {
        for (const r of revs) {
          const old = r.flows.find((x) => x.key === f.key)?.steps.find((x) => x.key === s.key);
          const shot = img(old?.assets);
          if (old && shot) {
            const rv = closed.find((x) => x.id === r.reviewId)!;
            return [{ key: s.key, title: s.title, assets: [shot], from: { reviewNumber: rv.number, reviewTitle: rv.title, version: r.number, revisionId: r.id, approved: r.approvals.length > 0 } }];
          }
        }
        return [];
      }),
    }))
    .filter((f) => f.steps.length);
  const sources = new Set(flows.flatMap((f) => f.steps.map((s) => s.from.reviewNumber)));
  return ok({ baseline: { id: "baseline", number: 0, flows }, reviews: sources.size, closedReviews: closed.length });
});
