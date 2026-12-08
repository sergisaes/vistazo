import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFeedback } from "../src/lib/feedback";
import { boundsOf, describeMarks, markPath, marksSvg, simplify } from "../src/lib/marks";
import type { Comment, Project, Review, Revision } from "../src/lib/model";
import { flowsFor, targetsFrom } from "../cli/lib/core.mjs";

test("marks: words for the agent, bounds and paths", () => {
  const box = { kind: "box" as const, pts: [0.6, 0.5, 0.2, 0.3] };
  assert.deepEqual(boundsOf(box), { x0: 0.2, y0: 0.3, x1: 0.6, y1: 0.5 });
  assert.deepEqual(describeMarks([box, { kind: "arrow", pts: [0.9, 0.1, 0.5, 0.4] }]), [
    "box around 20%–60% across, 30%–50% down",
    "arrow from 90% across, 10% down, pointing at 50% across, 40% down",
  ]);
  assert.equal(markPath(box, 100, 100), "M20 30H60V50H20Z");
  assert.match(markPath({ kind: "arrow", pts: [0, 0, 1, 1] }, 100, 100), /^M0 0L100 100M.*L100 100L/);
});

test("marks: a freehand stroke keeps its ends and drops crowded points", () => {
  const pts = Array.from({ length: 101 }, (_, i) => [i / 1000, 0.5]).flat();
  const s = simplify(pts);
  assert.ok(s.length < pts.length / 2);
  assert.deepEqual(s.slice(0, 2), [0, 0.5]);
  assert.deepEqual(s.slice(-2), [0.1, 0.5]);
});

test("marks: the server image escapes nothing it does not need (pin label is digits only)", () => {
  const svg = marksSvg([], 100, 100, { x: 0.5, y: 0.5, n: '1"><script>' });
  assert.doesNotMatch(svg, /<script/);
});

test("feedback: drawings and the image link reach the agent inside the data block", () => {
  const rev = { id: "r1", number: 1, flows: [{ key: "f", title: "Flow", steps: [{ key: "s", title: "Screen", assets: [] }] }], checks: {}, approvals: [], summary: "" } as unknown as Revision;
  const c = {
    id: "c1", originRevisionId: "r1", originRevisionNumber: 1, status: "open", body: "this", replies: [], author: { kind: "user", name: "Ana" },
    anchor: { type: "asset", flowKey: "f", stepKey: "s", assetId: "a", pathname: "p/x/y.png", x: 0.5, y: 0.5, marks: [{ kind: "box", pts: [0.1, 0.1, 0.2, 0.2] }] },
  } as unknown as Comment;
  const fb = buildFeedback({ project: { name: "A", checklist: [] } as unknown as Project, review: { number: 1, title: "T", purpose: "" } as unknown as Review, rev, comments: [c], origin: "https://v.test", nonce: "n" });
  const open = fb.json.open[0] as Record<string, unknown> & { where: Record<string, unknown> };
  assert.deepEqual(open.where.drawn_on_screenshot, ["box around 10%–20% across, 10%–20% down"]);
  assert.equal(open.image, "https://v.test/api/comments/c1/image");
});

test("flows for a change: paths pick flows, shared globs bring all of them", () => {
  const cfg = { flows: [{ key: "cart", paths: ["src/cart/**"] }, { key: "css", paths: ["src/**/*.css"] }, { key: "always" }], shared: ["src/theme/**"] };
  assert.deepEqual(flowsFor(cfg, ["src/cart/a/b.tsx"]).flows.map((f: { key: string }) => f.key), ["cart", "always"]);
  assert.deepEqual(flowsFor(cfg, ["src/x/y.css"]).flows.map((f: { key: string }) => f.key), ["css", "always"]);
  assert.equal(flowsFor(cfg, ["src/theme/tokens.ts"]).flows.length, 3);
});

test("versions to compare: web URLs or phone builds and links", () => {
  assert.equal(targetsFrom({}, { baseUrl: "http://a/" }).base, null);
  const t = targetsFrom({ liveUrl: "http://b/", baseUrl: "http://a/" }, {});
  assert.equal(t.head.baseUrl, "http://b/");
  assert.equal(t.base!.baseUrl, "http://a/");
  const m = targetsFrom({ app: "new.apk", baseApp: "old.apk", link: "exp+x://u2" }, {});
  assert.deepEqual([m.head.app, m.head.open, m.base!.app], ["new.apk", "exp+x://u2", "old.apk"]);
});
