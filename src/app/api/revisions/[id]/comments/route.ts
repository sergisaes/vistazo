import { nanoid } from "nanoid";
import { z } from "zod";
import { need } from "@/lib/auth";
import { col } from "@/lib/db";
import { bad, handle, ok } from "@/lib/http";
import { notify } from "@/lib/integrations";
import { TASK_KINDS, type Anchor, type Comment, type Revision } from "@/lib/model";
import { findShot } from "@/lib/pairs";
import { attachmentIn, toAttachments } from "@/lib/attachments";
import { revAccess } from "@/lib/revaccess";
import { clean } from "@/lib/untrusted";

type Ctx = { params: Promise<{ id: string }> };

const frac = z.number().min(0).max(1);
const mark = z
  .object({ kind: z.enum(["pen", "box", "arrow"]), pts: z.array(frac).min(4).max(600) })
  .refine((m) => m.pts.length % 2 === 0 && (m.kind === "pen" || m.pts.length === 4), "A box or an arrow has two points; a stroke, pairs of x,y");
const anchor = z.discriminatedUnion("type", [
  z.object({ type: z.literal("general") }),
  z.object({ type: z.literal("step"), flowKey: z.string().max(60), stepKey: z.string().max(60) }),
  z.object({
    type: z.literal("asset"),
    flowKey: z.string().max(60),
    stepKey: z.string().max(60),
    assetId: z.string().max(40),
    x: frac,
    y: frac,
    t: z.number().min(0).max(36000).optional(),
    marks: z.array(mark).max(24).optional(),
  }),
  z.object({
    type: z.literal("live"),
    url: z.string().max(2000),
    x: frac,
    y: frac,
    selector: z.string().max(500).optional(),
    text: z.string().max(300).optional(),
    viewport: z.object({ w: z.number().int(), h: z.number().int() }).optional(),
  }),
]);

const schema = z.object({ anchor, body: z.string().trim().min(1).max(4000), kind: z.enum(TASK_KINDS).optional(), attachments: z.array(attachmentIn).max(10).optional() });

/** "Checkout > Pay" or "Live, /cart": where the comment points, for notifications. */
function whereOf(rev: Revision, an: Anchor) {
  if (an.type === "live") return `Live, ${an.url.replace(/^https?:\/\/[^/]+/, "") || "/"}`;
  if (an.type === "general") return undefined;
  const f = [...rev.flows, ...(rev.base?.flows ?? [])].find((x) => x.key === an.flowKey && x.steps.some((y) => y.key === an.stepKey));
  const s = f?.steps.find((x) => x.key === an.stepKey);
  return f && s ? `${f.title} > ${s.title}${an.type === "asset" && an.before ? " (before)" : ""}` : undefined;
}

export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { rev, a, review } = await revAccess(req, id);
  need(a, "comment");
  const b = schema.parse(await req.json());
  const an = b.anchor as Anchor;
  // What comes from the browser is third-party data too: strip invisible characters.
  if (an.type === "live") {
    an.url = clean(an.url, 2000);
    if (an.selector) an.selector = clean(an.selector, 500);
    if (an.text) an.text = clean(an.text, 300);
  }
  if (an.type === "asset") {
    // Not on this version or its base: maybe on an earlier version of the same review.
    const shot =
      findShot(rev, [], an) ??
      findShot(rev, (await col.revisions().where("reviewId", "==", rev.reviewId).get()).docs.map((d) => d.data() as Revision).filter((r) => r.number < rev.number), an);
    if (!shot) throw bad("That screenshot does not belong to this review");
    an.pathname = shot.asset.pathname;
    if (shot.before) an.before = true;
  }
  const now = Date.now();
  const c: Comment = {
    id: nanoid(10),
    projectId: rev.projectId,
    reviewId: rev.reviewId,
    originRevisionId: rev.id,
    originRevisionNumber: rev.number,
    // On an older design it is still for whoever makes the next one: it counts on the latest too.
    revisionIds: [...new Set([rev.id, review.latestRevisionId])],
    anchor: an,
    body: clean(b.body),
    author: a.author,
    status: "open",
    replies: [],
    events: [{ type: "created", at: now, by: a.author, revisionId: rev.id }],
    createdAt: now,
    ...(b.kind ? { kind: b.kind } : {}),
    ...(b.attachments?.length ? { attachments: toAttachments(b.attachments, rev.projectId, a.author, now) } : {}),
  };
  await col.comments().doc(c.id).set(c);
  notify(req, { type: "comment", reviewId: rev.reviewId, actor: a.author, excerpt: c.body, where: whereOf(rev, an) });
  return ok({ comment: c });
});
