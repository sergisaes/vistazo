import { get } from "@vercel/blob";
import { access } from "@/lib/auth";
import { handle, notFound } from "@/lib/http";
import { readLocal } from "@/lib/storage";

type Ctx = { params: Promise<{ path: string[] }> };

// Attachments are PRIVATE blobs. They are always served through here, checking
// project access on every request: revoking a guest link also cuts access to
// screenshots and videos.
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { path } = await params;
  const pathname = path.map(decodeURIComponent).join("/");
  const m = /^p\/([^/]+)\//.exec(pathname);
  if (!m) throw notFound();
  await access(req, m[1]);
  const local = await readLocal(pathname);
  const res = local ? null : process.env.BLOB_READ_WRITE_TOKEN ? await get(pathname, { access: "private" }) : null;
  if (!local && !res) throw notFound();
  const type = local?.contentType ?? res?.blob.contentType ?? "application/octet-stream";
  const size = local?.size ?? res?.blob.size;
  const h = new Headers();
  h.set("Content-Type", type);
  if (size != null) h.set("Content-Length", String(size));
  h.set("Cache-Control", "private, max-age=600");
  h.set("X-Content-Type-Options", "nosniff");
  // HTML artifacts are downloaded, never rendered on our origin.
  if (/html|javascript|svg/.test(type)) h.set("Content-Disposition", "attachment");
  return new Response(local ? new Uint8Array(local.body) : res!.stream, { headers: h });
});
