// Baselines: what each branch (develop, main…) looks like, screen by screen.
//
// Nobody has to upload "before" screenshots for every PR. Vistazo keeps, per app and
// branch, the latest screenshot of each screen, fed by:
//   - CI captures of the branch itself (`vistazo baseline`),
//   - the base shots an agent sends with a PR (`--base-shots`),
//   - approved reviews when they are closed (merged) into the branch.
// Every new version is compared with the baseline of the branch it merges into.
import { col, db } from "./db";
import type { Baseline, BaselineScreen, Flow, Project, Review } from "./model";

const docId = (projectId: string, branch: string) => `${projectId}~${encodeURIComponent(branch)}`;

export async function getBaseline(projectId: string, branch: string) {
  const s = await col.baselines().doc(docId(projectId, branch)).get();
  return s.exists ? (s.data() as Baseline) : null;
}

export async function listBaselines(projectId: string) {
  const s = await col.baselines().where("projectId", "==", projectId).get();
  return s.docs.map((d) => d.data() as Baseline);
}

/** Puts the screenshots of `flows` into the branch's baseline (newer wins, screen by screen). */
export async function mergeIntoBaseline(projectId: string, branch: string, flows: Flow[], from: BaselineScreen["from"], at = Date.now()) {
  const ref = col.baselines().doc(docId(projectId, branch));
  let n = 0;
  await db().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as Baseline | undefined;
    const screens = { ...(cur?.screens ?? {}) };
    for (const f of flows)
      for (const s of f.steps) {
        const asset = s.assets.find((a) => a.kind === "image");
        const k = `${f.key}/${s.key}`;
        if (!asset || (screens[k] && screens[k].at > at)) continue;
        screens[k] = { flowKey: f.key, flowTitle: f.title, stepKey: s.key, stepTitle: s.title, asset, at, ...(from ? { from } : {}) };
        n++;
      }
    tx.set(ref, { projectId, branch, updatedAt: Date.now(), screens } satisfies Baseline);
  });
  return n;
}

/** The screens of `flows` as they look on the baseline: what a version is compared with. */
export function baseFor(b: Baseline, flows: { key: string; steps: { key: string }[] }[]): Flow[] {
  return flows
    .map((f) => ({
      key: f.key,
      title: f.key,
      steps: f.steps.flatMap((s) => {
        const x = b.screens[`${f.key}/${s.key}`];
        return x ? [{ key: s.key, title: x.stepTitle, assets: [x.asset] }] : [];
      }),
    }))
    .filter((f) => f.steps.length);
}

/**
 * Branch a review merges into: its own target, the app's base branch, or, if the app
 * has a single baseline, that one.
 */
export async function targetOf(p: Project, rv?: Pick<Review, "target"> | null, hint?: string) {
  const t = rv?.target || hint || p.baseBranch;
  if (t) return t;
  const all = await listBaselines(p.id);
  return all.length === 1 ? all[0].branch : null;
}
