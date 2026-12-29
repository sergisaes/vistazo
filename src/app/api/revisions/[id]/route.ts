import { col } from "@/lib/db";
import { isFresh, linksOf, slimFlows } from "@/lib/evolution";
import { handle, ok } from "@/lib/http";
import type { Comment, Revision, ShareLink } from "@/lib/model";
import { ownWork, revAccess } from "@/lib/revaccess";
import { isShared } from "@/lib/revisions";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { rev, a, review } = await revAccess(req, id);
  const [said, prev, all, links] = await Promise.all([
    col.comments().where("reviewId", "==", rev.reviewId).get(),
    rev.previousRevisionId ? col.revisions().doc(rev.previousRevisionId).get() : null,
    col.revisions().where("reviewId", "==", rev.reviewId).get(),
    col.links().where("reviewId", "==", rev.reviewId).get(),
  ]);
  const p = a.project;
  const revs = all.docs.map((d) => d.data() as Revision).sort((x, y) => y.number - x.number);
  const history = said.docs.map((d) => d.data() as Comment).sort((x, y) => x.createdAt - y.createdAt);
  const comments = history.filter((c) => c.revisionIds.includes(id));
  // How it was before the first version: the "before" of the newest version that has one.
  const origin = revs.find((r) => r.base?.flows.length)?.base;
  const versions = revs.map((r) => ({
      id: r.id,
      number: r.number,
      title: r.title,
      summary: r.summary,
      createdAt: r.createdAt,
      approved: r.approvals.length > 0,
      verdicts: r.verdicts ?? [],
      publishedBy: r.publishedBy,
      source: r.source,
      meta: r.meta ?? {},
      screens: r.flows.reduce((n, f) => n + f.steps.length, 0),
      live: !!r.liveUrl,
      flows: slimFlows(r.flows),
      links: linksOf(r),
    }));
  const latest = revs[0] ?? rev;
  const latestOpen = history.filter((c) => c.revisionIds.includes(latest.id));
  return ok({
    revision: rev,
    previous: prev?.exists ? (prev.data() as Revision) : null,
    // File names stay with the team: a guest link shows screens, not the repo.
    review: a.author.kind === "guest" ? { ...review, code: undefined } : review,
    latest: {
      id: latest.id,
      number: latest.number,
      verdicts: latest.verdicts ?? [],
      openComments: latestOpen.filter((c) => c.status === "open").length,
      openHere: latestOpen.filter((c) => c.status === "open" && isFresh(c, latest)).length,
    },
    versions,
    before: origin ? { label: origin.label, flows: slimFlows(origin.flows) } : null,
    comments,
    history,
    shared: isShared(p, review, links.docs.map((d) => d.data() as ShareLink)),
    project: { id: p.id, name: p.name, context: p.context, checklist: p.checklist, platform: p.platform ?? null, kinds: p.kinds ?? [] },
    me: { role: a.role, name: a.author.name, id: a.author.id, kind: a.author.kind, can: a.can, isAuthor: ownWork(a.author, review, latest) },
  });
});
