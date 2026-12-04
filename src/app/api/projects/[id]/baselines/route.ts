import { z } from "zod";
import { access, need } from "@/lib/auth";
import { listBaselines, mergeIntoBaseline } from "@/lib/baselines";
import { col } from "@/lib/db";
import { bad, handle, ok } from "@/lib/http";
import { publishSchema } from "@/lib/revisions";

type Ctx = { params: Promise<{ id: string }> };

/** Branches with a baseline, and how many screens each one has. */
export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  await access(req, id);
  const all = await listBaselines(id);
  return ok({ baselines: all.map((b) => ({ branch: b.branch, screens: Object.keys(b.screens).length, updatedAt: b.updatedAt })) });
});

const schema = z.object({
  branch: z.string().trim().min(1).max(200),
  flows: publishSchema.shape.flows,
  /** Make it the branch PRs are compared with by default. */
  default: z.boolean().optional(),
});

/** Screenshots of a branch as it is (CI on develop/main): they become its baseline. */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const a = await access(req, id);
  need(a, "publish");
  const b = schema.parse(await req.json());
  for (const f of b.flows) for (const s of f.steps) for (const x of s.assets) if (!x.pathname.startsWith(`p/${id}/`)) throw bad(`Attachment outside this app: ${x.name}`);
  const flows = b.flows.map((f) => ({ ...f, steps: f.steps.map((s) => ({ ...s, assets: s.assets.map((x, i) => ({ ...x, id: `bl${Date.now().toString(36)}${i}` })) })) }));
  const n = await mergeIntoBaseline(id, b.branch, flows, { how: "ci" });
  if (b.default || !a.project.baseBranch) await col.projects().doc(id).update({ baseBranch: a.project.baseBranch && !b.default ? a.project.baseBranch : b.branch });
  return ok({ branch: b.branch, screens: n });
});
