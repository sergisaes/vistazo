import { access, need } from "@/lib/auth";
import { bad, handle, ok } from "@/lib/http";
import { isUploadPath, localDir, writeLocal } from "@/lib/storage";

type Ctx = { params: Promise<{ path: string[] }> };

const MAX = 200 * 1024 * 1024;
const ALLOWED = /^(image\/|video\/|application\/(pdf|zip|json)$|text\/(html|plain)$)/;

// Upload target when files live on disk (VISTAZO_LOCAL_FILES). Same rules as the Blob
// token: only someone who can publish in that app, only inside p/<app>/, bounded type
// and size, and a file is never overwritten.
export const PUT = handle(async (req: Request, { params }: Ctx) => {
  if (!localDir()) throw bad("Files are not stored on disk here");
  const { path } = await params;
  const pathname = path.map(decodeURIComponent).join("/");
  const pid = /^p\/([^/]+)\//.exec(pathname)?.[1] ?? "";
  need(await access(req, pid), "publish");
  if (!isUploadPath(pathname, pid)) throw bad("Invalid path");
  const type = (req.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
  if (!ALLOWED.test(type)) throw bad("File type not allowed");
  const body = Buffer.from(await req.arrayBuffer());
  if (!body.length || body.length > MAX) throw bad("Empty or too large");
  await writeLocal(pathname, body, type);
  return ok({ pathname });
});
