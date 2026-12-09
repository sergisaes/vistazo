import { access, needScope } from "./auth";
import { notFound } from "./http";
import type { Author, Review, Revision } from "./model";
import { ensureMigrated, getReview, getRevision } from "./revisions";

/** Version + review + access, checking the scope of guest links. */
export async function revAccess(req: Request, revisionId: string) {
  let rev = await getRevision(revisionId);
  if (!rev) throw notFound("Version not found");
  if (!rev.reviewId) {
    await ensureMigrated(rev.projectId);
    rev = (await getRevision(revisionId))!;
  }
  const a = await access(req, rev.projectId);
  needScope(a, rev.reviewId);
  const review = (await getReview(rev.reviewId)) as Review;
  return { rev, a, review };
}

export async function reviewAccess(req: Request, reviewId: string) {
  const review = await getReview(reviewId);
  if (!review) throw notFound("Review not found");
  const a = await access(req, review.projectId);
  needScope(a, review.id);
  return { review, a };
}

/**
 * Whether this is the person's own work, which they cannot approve. A version their agent
 * published with their key is the agent's work: they are the one who reviews it.
 */
export const ownWork = (who: Author, review: Review, rev: Revision) =>
  who.kind === "user" && who.id === review.author.id && rev.publishedBy?.via !== "apikey";
