// Pairing screenshots between two sets of flows by their stable keys (flow/step).
// Pure: used by the browser (Changes view) and by the server (automatic diff).
import type { Asset, Flow } from "./model";

export type Pair = { flow: string; step: string; key: string; before?: Asset; after?: Asset };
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
      if (img(s) || img(ps)) out.push({ flow: f.title, step: s.title, key: k, before: img(ps), after: img(s) });
    }
  if (withGone)
    for (const f of prev.flows)
      for (const s of f.steps) {
        const k = `${f.key}/${s.key}`;
        if (!seen.has(k) && img(s)) out.push({ flow: f.title, step: s.title, key: k, before: img(s) });
      }
  return out;
}
