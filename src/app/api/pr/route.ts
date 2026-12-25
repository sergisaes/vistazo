import { currentUser } from "@/lib/auth";
import { col } from "@/lib/db";
import { bad, handle, ok, unauthorized } from "@/lib/http";
import { prOf, REPO_RE } from "@/lib/integrations";
import type { Project } from "@/lib/model";
import { ensureMigrated, summarizeReviews } from "@/lib/revisions";

// The review of a pull request, by its address: /api/pr?repo=owner/name&n=123.
// Used by /owner/name/pull/123 and by the browser extension.
export const GET = handle(async (req: Request) => {
  const user = await currentUser();
  if (!user) throw unauthorized();
  const q = new URL(req.url).searchParams;
  const repo = q.get("repo") ?? "", n = Number(q.get("n"));
  if (!REPO_RE.test(repo) || !Number.isInteger(n) || n < 1) throw bad("Say which pull request: ?repo=owner/name&n=123");
  const snap = await col.projects().where("memberIds", "array-contains", user.id).get();
  const all = snap.docs.map((d) => d.data() as Project);
  // Apps of that repo first; one without a repo may still have the review.
  const mine = all.filter((p) => !p.repo || p.repo.toLowerCase() === repo.toLowerCase());
  const found = (
    await Promise.all(
      mine.map(async (p) => {
        await ensureMigrated(p.id);
        return (await summarizeReviews(p.id)).filter((r) => prOf(r.prUrl, repo) === n).map((review) => ({ project: { id: p.id, name: p.name }, review }));
      }),
    )
  )
    .flat()
    .sort((a, b) => Number(b.review.status === "open") - Number(a.review.status === "open") || Number(b.review.screens > 0) - Number(a.review.screens > 0) || b.review.updatedAt - a.review.updatedAt)[0];
  return ok({ found: found ?? null, app: mine.find((p) => p.repo)?.id ?? null });
});
