import type { Revision } from "./model";

/**
 * What to test that nobody has to write: every screen that changed or is new in this
 * version (from the automatic diff) is one item to check by eye. Pure: server and browser.
 */
export function screenChecks(r: Pick<Revision, "diff" | "flows">) {
  return (r.diff?.screens ?? [])
    .filter((s) => s.status === "changed" || s.status === "new")
    .map((s) => {
      const [fk, sk] = s.key.split("/");
      const step = r.flows.find((f) => f.key === fk)?.steps.find((x) => x.key === sk);
      return { id: `s_${fk}__${sk}`, key: s.key, title: step?.title ?? sk, status: s.status, zones: s.zones.length, after: s.after };
    });
}
