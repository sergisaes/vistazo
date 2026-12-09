import { FieldValue } from "firebase-admin/firestore";
import { nanoid } from "nanoid";
import { z } from "zod";
import { access, need, needScope } from "@/lib/auth";
import { clean } from "@/lib/untrusted";
import { col } from "@/lib/db";
import { attachmentIn, toAttachments } from "@/lib/attachments";
import { notify } from "@/lib/integrations";
import { forbidden, handle, notFound, ok } from "@/lib/http";
import { TASK_KINDS, type Comment, type Revision } from "@/lib/model";

type Ctx = { params: Promise<{ id: string }> };

const url = z.string().trim().url().max(2000).refine((u) => /^https?:\/\//.test(u), "Only http(s) links");

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reply"), body: z.string().trim().min(1).max(4000), revisionId: z.string().optional() }),
  z.object({ action: z.literal("resolve"), revisionId: z.string(), body: z.string().trim().max(4000).optional() }),
  z.object({ action: z.literal("reopen"), revisionId: z.string(), body: z.string().trim().max(4000).optional() }),
  z.object({ action: z.literal("kind"), kind: z.enum(TASK_KINDS).nullable() }),
  z.object({ action: z.literal("link"), url: url, label: z.string().trim().max(80).optional() }),
  z.object({ action: z.literal("attach"), attachments: z.array(attachmentIn).min(1).max(10), body: z.string().trim().max(4000).optional() }),
  z.object({ action: z.literal("unlink"), url: z.string().max(2000) }),
  // The developer: "fixed in this version / in this PR". The reviewer then accepts (resolve) or reopens.
  z.object({ action: z.literal("fixed"), revisionId: z.string().optional(), latest: z.boolean().optional(), url: url.optional(), body: z.string().trim().max(4000).optional() }),
]);

/** The authoring side (team or its agent) says what fixed it. */
function dev(a: Awaited<ReturnType<typeof access>>) {
  if (!a.can.resolve && !a.can.publish) throw forbidden("Only the authoring team can mark a fix");
}

export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const ref = col.comments().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Comment not found");
  const c = snap.data() as Comment;
  const a = await access(req, c.projectId);
  if (c.reviewId) needScope(a, c.reviewId);
  const b = schema.parse(await req.json());
  const now = Date.now();
  const reply = (body: string) => ({ id: nanoid(8), body: clean(body), author: a.author, at: now });

  if (b.action === "reply") {
    need(a, "comment");
    await ref.update({
      replies: FieldValue.arrayUnion(reply(b.body)),
      events: FieldValue.arrayUnion({ type: "reply", at: now, by: a.author, revisionId: b.revisionId }),
    });
  } else if (b.action === "resolve") {
    need(a, "resolve");
    await ref.update({
      status: "resolved",
      resolvedAt: now,
      resolvedBy: a.author,
      resolvedInRevisionId: b.revisionId,
      ...(b.body ? { replies: FieldValue.arrayUnion(reply(b.body)) } : {}),
      events: FieldValue.arrayUnion({ type: "resolved", at: now, by: a.author, revisionId: b.revisionId }),
    });
  } else if (b.action === "kind") {
    need(a, "comment");
    await ref.update({ kind: b.kind ?? FieldValue.delete(), events: FieldValue.arrayUnion({ type: "kind", at: now, by: a.author, body: b.kind ?? "" }) });
  } else if (b.action === "link") {
    dev(a);
    const link = { url: clean(b.url, 2000), ...(b.label ? { label: clean(b.label, 80) } : {}), by: a.author, at: now };
    await ref.update({ links: [...(c.links ?? []).filter((l) => l.url !== link.url), link], events: FieldValue.arrayUnion({ type: "linked", at: now, by: a.author, body: link.url }) });
  } else if (b.action === "attach") {
    need(a, "comment");
    const add = toAttachments(b.attachments, c.projectId, a.author, now);
    if ((c.attachments?.length ?? 0) + add.length > 20) throw forbidden("Up to 20 files per comment");
    await ref.update({
      attachments: [...(c.attachments ?? []), ...add],
      ...(b.body ? { replies: FieldValue.arrayUnion(reply(b.body)) } : {}),
      events: FieldValue.arrayUnion({ type: "attached", at: now, by: a.author, body: add.map((x) => x.name).join(", ") }),
    });
  } else if (b.action === "unlink") {
    dev(a);
    await ref.update({ links: (c.links ?? []).filter((l) => l.url !== b.url) });
  } else if (b.action === "fixed") {
    dev(a);
    // "latest": the newest version of this review (what an agent just published).
    let r: Revision | undefined;
    if (b.latest) r = (await col.revisions().where("reviewId", "==", c.reviewId).get()).docs.map((d) => d.data() as Revision).sort((x, y) => y.number - x.number)[0];
    else if (b.revisionId) r = (await col.revisions().doc(b.revisionId).get()).data() as Revision | undefined;
    if ((b.latest || b.revisionId) && (!r || r.reviewId !== c.reviewId)) throw notFound("That version is not in this review");
    // Fixed "in" the version where it was reported means nothing: leave the version out.
    if (r?.id === c.originRevisionId) r = undefined;
    const fix = { ...(r ? { revisionId: r.id, revisionNumber: r.number } : {}), ...(b.url ? { url: clean(b.url, 2000) } : {}), by: a.author, at: now };
    await ref.update({
      fix,
      ...(b.url ? { links: [...(c.links ?? []).filter((l) => l.url !== b.url), { url: fix.url, by: a.author, at: now }] } : {}),
      ...(b.body ? { replies: FieldValue.arrayUnion(reply(b.body)) } : {}),
      ...(r ? { revisionIds: FieldValue.arrayUnion(r.id) } : {}),
      events: FieldValue.arrayUnion({ type: "fixed", at: now, by: a.author, ...(r ? { revisionId: r.id } : {}), ...(b.url ? { body: fix.url } : {}) }),
    });
  } else {
    // Reopen: whoever resolves can do it, and so can the reviewer (if they disagree).
    need(a, "comment");
    await ref.update({
      status: "open",
      resolvedAt: FieldValue.delete(),
      resolvedBy: FieldValue.delete(),
      resolvedInRevisionId: FieldValue.delete(),
      fix: FieldValue.delete(),
      ...(b.body ? { replies: FieldValue.arrayUnion(reply(b.body)) } : {}),
      revisionIds: FieldValue.arrayUnion(b.revisionId),
      events: FieldValue.arrayUnion({ type: "reopened", at: now, by: a.author, revisionId: b.revisionId }),
    });
  }
  if (c.reviewId && b.action !== "unlink" && b.action !== "kind")
    notify(req, b.action === "reply" ? { type: "comment", reviewId: c.reviewId, actor: a.author, excerpt: b.body } : { type: "updated", reviewId: c.reviewId });
  return ok({ comment: (await ref.get()).data() });
});
