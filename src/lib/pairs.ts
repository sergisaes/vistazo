// Pairing screenshots between two sets of flows by their stable keys (flow/step).
// Pure: used by the browser (Changes view) and by the server (automatic diff).
import type { Asset, Flow } from "./model";

export type Pair = { flow: string; step: string; key: string; before?: Asset; after?: Asset; /** The screen is on both sides, but one of them has no screenshot: neither new nor removed. */ noShot?: boolean };
export type Shots = { flows: Flow[] };

const img = (s?: { assets: Asset[] }) => s?.assets.find((a) => a.kind === "image");

/** Pairs screenshots by flow/step between two versions. `withGone`: also list screens only in `prev`. */
export function pairs(prev: Shots, cur: Shots, withGone = true): Pair[] {
  const out: Pair[] = [];
  const seen = new Set<string>();
  for (const f of cur.flows)
    for (const s of f.steps) {
      const ps = prev.flows.find((x) => x.key === f.key)?.steps.find((x) => x.key === s.key);
      const k = `${f.key}/${s.key}`;
      seen.add(k);
      if (img(s) || img(ps)) out.push({ flow: f.title, step: s.title, key: k, before: img(ps), after: img(s), ...(ps && !(img(s) && img(ps)) ? { noShot: true } : {}) });
    }
  if (withGone)
    for (const f of prev.flows)
      for (const s of f.steps) {
        const k = `${f.key}/${s.key}`;
        if (!seen.has(k) && img(s)) out.push({ flow: f.title, step: s.title, key: k, before: img(s) });
      }
  return out;
}

/**
 * Each screen once. Flows share screens (the first step of three ways to pay): the same
 * screenshot is reviewed one time, where it can be compared, and a screen that is still
 * there in another flow is not a removed one.
 */
export function distinct(ps: Pair[]): Pair[] {
  const path = (a?: Asset) => a?.pathname;
  const seen = new Set<string>();
  return ps.filter((p) => {
    const others = ps.filter((o) => o !== p);
    if (p.before && !p.after && others.some((o) => o.after && path(o.before) === path(p.before))) return false;
    if (p.after && !p.before && others.some((o) => o.before && path(o.after) === path(p.after))) return false;
    if (!p.before && !p.after) return true;
    const k = `${path(p.before)}|${path(p.after)}`;
    return !seen.has(k) && !!seen.add(k);
  });
}

/** The pair that shows a screen, by its key or, if it was left out as repeated, by its screenshot. */
export function pairOf(kept: Pair[], all: Pair[], key: string): Pair | undefined {
  const p = all.find((x) => x.key === key);
  return kept.find((x) => x.key === key) ?? (p && (kept.find((x) => p.after && x.after?.pathname === p.after.pathname) ?? kept.find((x) => p.before && x.before?.pathname === p.before.pathname)));
}

/**
 * Where a screenshot of a review is: in this version, or on its "before" side (the base
 * branch, or an earlier version of the same review). Undefined: not part of the review.
 */
export function findShot(cur: Shots & { base?: Shots }, earlier: Shots[], at: { flowKey: string; stepKey: string; assetId: string }): { asset: Asset; before: boolean } | undefined {
  const look = (s?: Shots) => s?.flows.find((f) => f.key === at.flowKey)?.steps.find((x) => x.key === at.stepKey)?.assets.find((a) => a.id === at.assetId);
  const now = look(cur);
  if (now) return { asset: now, before: false };
  for (const s of [cur.base, ...earlier]) {
    const asset = look(s);
    if (asset) return { asset, before: true };
  }
}
