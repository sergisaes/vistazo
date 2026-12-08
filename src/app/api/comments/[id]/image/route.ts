import sharp from "sharp";
import { access, needScope } from "@/lib/auth";
import { col } from "@/lib/db";
import { bad, handle, notFound } from "@/lib/http";
import { marksSvg } from "@/lib/marks";
import type { Comment } from "@/lib/model";
import { readBytes } from "@/lib/visualdiff";

type Ctx = { params: Promise<{ id: string }> };

/**
 * The screenshot a comment points at, with its pin and what the reviewer drew on top,
 * as one PNG: what the agent looks at to know exactly what was marked.
 */
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const snap = await col.comments().doc(id).get();
  if (!snap.exists) throw notFound("Comment not found");
  const c = snap.data() as Comment;
  const a = await access(req, c.projectId);
  if (c.reviewId) needScope(a, c.reviewId);
  if (c.anchor.type !== "asset" || !c.anchor.pathname) throw bad("This comment is not on a screenshot");
  const src = await readBytes(c.anchor.pathname);
  if (!src) throw notFound("Screenshot not found");
  const img = sharp(src).flatten({ background: "#ffffff" });
  const { width = 0, height = 0 } = await img.metadata();
  if (!width || !height) throw bad("Not an image");
  const svg = marksSvg(c.anchor.marks ?? [], width, height, { x: c.anchor.x, y: c.anchor.y, n: "" });
  const png = await img.composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer();
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=60" } });
});
