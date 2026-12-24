// "Before" and "now" of a review: what counts as removed, and where a comment points.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFeedback } from "../src/lib/feedback";
import type { Asset, Comment, Flow, Project, Review, Revision } from "../src/lib/model";
import { distinct, findShot, pairOf, pairs } from "../src/lib/pairs";

const shot = (id: string): Asset => ({ id, kind: "image", pathname: `p/x/${id}`, name: id, contentType: "image/png", origin: "manual" });
const flow = (steps: Record<string, string | null>): Flow[] => [{ key: "f", title: "Pay", steps: Object.entries(steps).map(([key, a]) => ({ key, title: key, assets: a ? [shot(a)] : [] })) }];
const before = { flows: flow({ cart: "b1", address: "b2", sign: "b3" }) };
const now = { flows: flow({ cart: "n1", sign: null, done: "n4" }) };

test("a screen that is still there without a screenshot is not a removed screen", () => {
  const by = Object.fromEntries(pairs(before, now).map((p) => [p.key, p]));
  assert.equal(by["f/sign"].noShot, true);
  assert.equal(by["f/address"].noShot, undefined);
  assert.equal(by["f/address"].after, undefined);
  assert.equal(by["f/done"].noShot, undefined);
  assert.equal(by["f/cart"].noShot, undefined);
});

test("a comment can point at the old screenshot, and only at one of this review", () => {
  const at = (stepKey: string, assetId: string) => ({ flowKey: "f", stepKey, assetId });
  assert.equal(findShot({ ...now, base: before }, [], at("cart", "n1"))?.before, false);
  assert.equal(findShot({ ...now, base: before }, [], at("address", "b2"))?.before, true);
  assert.equal(findShot(now, [before], at("cart", "b1"))?.before, true);
  assert.equal(findShot(now, [], at("cart", "b1")), undefined);
  assert.equal(findShot({ ...now, base: before }, [], at("cart", "b2")), undefined);
});

test("the agent is told when a comment is about how it was, even on a removed screen", () => {
  const rev = { id: "r", projectId: "p", reviewId: "v", number: 1, title: "t", summary: "", previews: [], flows: now.flows, base: { label: "main", flows: before.flows }, source: "agent", publishedBy: { id: "", name: "", via: "user" }, createdAt: 0, approvals: [], checks: {} } as Revision;
  const c = { id: "c", originRevisionId: "r", originRevisionNumber: 1, revisionIds: ["r"], anchor: { type: "asset", flowKey: "f", stepKey: "address", assetId: "b2", pathname: "p/x/b2", x: 0.5, y: 0.5, before: true }, body: "Keep this", author: { kind: "user", name: "Ana" }, status: "open", replies: [], events: [], createdAt: 0 } as unknown as Comment;
  const { json } = buildFeedback({ project: { name: "App", checklist: [] } as unknown as Project, review: { id: "v", number: 1, title: "t" } as Review, rev, comments: [c], origin: "https://x" });
  const w = json.open[0].where as Record<string, unknown>;
  assert.match(String(w.shows), /before this change/);
  assert.equal(w.screen, "address");
});

test("a screen shared by several flows is reviewed once, where it can be compared", () => {
  const f = (key: string, steps: Record<string, string>): Flow => ({ ...flow(steps)[0], key });
  const all = pairs({ flows: [f("card", { cart: "b1", sign: "b2", ask: "b3" })] }, { flows: [f("cash", { cart: "n1" }), f("card", { cart: "n1", sign: "n2" }), f("bank", { cart: "n1", sign: "n2" })] });
  const kept = distinct(all);
  assert.deepEqual(kept.map((p) => p.key), ["card/cart", "card/sign", "card/ask"]);
  assert.equal(pairOf(kept, all, "bank/sign")?.key, "card/sign");
  // Kept in one flow, dropped from another: not a removed screen.
  const both = distinct(pairs({ flows: [f("card", { ask: "b3" }), f("cash", { ask: "b3" })] }, { flows: [f("card", { ask: "n3" }), f("cash", {})] }));
  assert.deepEqual(both.map((p) => p.key), ["card/ask"]);
});
