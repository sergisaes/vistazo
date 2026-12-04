import { nanoid } from "nanoid";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { col } from "@/lib/db";
import { handle, ok, unauthorized } from "@/lib/http";
import type { Project } from "@/lib/model";

export const GET = handle(async () => {
  const user = await currentUser();
  if (!user) throw unauthorized();
  const snap = await col.projects().where("memberIds", "array-contains", user.id).get();
  const projects = snap.docs
    .map((d) => d.data() as Project)
    .sort((a, b) => b.createdAt - a.createdAt)
    .sort((a, b) => Number(!!a.loose) - Number(!!b.loose))
    .map((p) => ({ id: p.id, name: p.name, role: p.members[user.id], reviewCount: p.reviewCount ?? null, revisionCount: p.revisionCount, repo: p.repo ?? null, baseBranch: p.baseBranch ?? null, loose: !!p.loose, platform: p.platform ?? null }));
  return ok({ projects });
});

const schema = z.union([
  z.object({ loose: z.literal(true) }),
  z.object({ name: z.string().min(1).max(100), context: z.string().max(20000).default(""), repo: z.string().trim().regex(/^[\w.-]+\/[\w.-]+$/).max(200).optional().or(z.literal("").transform(() => undefined)) }),
]);

export const POST = handle(async (req: Request) => {
  const user = await currentUser();
  if (!user) throw unauthorized();
  const b = schema.parse(await req.json());
  // A review with no project: the user's own bucket, created the first time.
  if ("loose" in b) {
    const mine = await col.projects().where("createdBy", "==", user.id).where("loose", "==", true).limit(1).get();
    if (!mine.empty) return ok({ id: mine.docs[0].id });
  }
  const p: Project = {
    id: nanoid(10),
    name: "loose" in b ? "No project" : b.name,
    context: "loose" in b ? "" : b.context,
    ...("loose" in b ? { loose: true } : b.repo ? { repo: b.repo } : {}),
    checklist: [],
    members: { [user.id]: "owner" },
    memberIds: [user.id],
    createdAt: Date.now(),
    createdBy: user.id,
    revisionCount: 0,
    reviewCount: 0,
  };
  await col.projects().doc(p.id).set(p);
  return ok({ id: p.id });
});
