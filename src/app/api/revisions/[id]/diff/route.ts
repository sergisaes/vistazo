import { need } from "@/lib/auth";
import { handle, ok } from "@/lib/http";
import { revAccess } from "@/lib/revaccess";
import { computeDiff } from "@/lib/visualdiff";

type Ctx = { params: Promise<{ id: string }> };

/**
 * What changed in a version, computed by the server: per screen its status, the zones
 * that changed and, for changed screens, an image with them marked (`marked`, a file
 * path to download through /api/files). The agent uses it to show the changes on a PR.
 */
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { rev } = await revAccess(req, id);
  const origin = new URL(req.url).origin;
  const diff = rev.diff ?? (new URL(req.url).searchParams.has("compute") ? await computeDiff(id) : null);
  return ok({ diff, files: Object.fromEntries((diff?.screens ?? []).filter((s) => s.marked).map((s) => [s.key, `${origin}/api/files/${s.marked}`])) });
});

/** Computes it again (after a baseline changed, say). */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const { a } = await revAccess(req, id);
  need(a, "publish");
  return ok({ diff: await computeDiff(id) });
});
