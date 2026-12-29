import assert from "node:assert/strict";
import { test } from "node:test";
import { conceptTitle, evolve, isFresh, linkName, linksOf, slimFlows, versionOf, type SlimFlow } from "../src/lib/evolution";
import type { Comment, Flow } from "../src/lib/model";

const flow = (key: string, steps: Record<string, string | null>): SlimFlow => ({
  key,
  title: key,
  steps: Object.entries(steps).map(([k, p]) => ({ key: k, title: k, ...(p ? { shot: { id: p, pathname: p } } : {}) })),
});
const before = { flows: [flow("pay", { form: "b1", old: "b2" })] };
const versions = [
  { number: 2, flows: [flow("pay", { form: "p2", done: "p3" })] },
  { number: 1, flows: [flow("pay", { form: "p1" })] },
];
const on = (pathname: string, origin: number) => ({ anchor: { type: "asset", flowKey: "pay", stepKey: "form", assetId: "x", pathname, x: 0, y: 0 }, originRevisionNumber: origin }) as unknown as Comment;

test("a screen lists its versions from the oldest, before first", () => {
  const s = evolve(versions, before);
  assert.deepEqual(s.map((x) => [x.key, x.stops.map((y) => y.version)]), [
    ["pay/form", [0, 1, 2]],
    ["pay/done", [2]],
    ["pay/old", [0]],
  ]);
});

test("the same image again is not another design", () => {
  const same = [...versions, { number: 3, flows: [flow("pay", { form: "p2" })] }];
  assert.deepEqual(evolve(same).find((x) => x.key === "pay/form")!.stops.map((x) => x.version), [1, 2]);
});

test("a screen shared by two flows shows once, and one without a screenshot does not show", () => {
  assert.equal(evolve([{ number: 1, flows: [flow("a", { s: "x", none: null }), flow("b", { s: "x" })] }]).length, 1);
});

test("a comment belongs to the version of the screenshot it points at", () => {
  assert.equal(versionOf(on("p1", 2), versions, before), 1);
  assert.equal(versionOf(on("p2", 2), versions, before), 2);
  assert.equal(versionOf(on("b1", 2), versions, before), 0);
  assert.equal(versionOf({ anchor: { type: "general" }, originRevisionNumber: 1 }, versions, before), 1);
});

test("a comment on an older design, written after the latest came out, still needs an answer", () => {
  const latest = { id: "v2", createdAt: 100 };
  assert.equal(isFresh({ originRevisionId: "v1", createdAt: 50 }, latest), false);
  assert.equal(isFresh({ originRevisionId: "v1", createdAt: 150 }, latest), true);
  assert.equal(isFresh({ originRevisionId: "v2", createdAt: 100 }, latest), true);
});

test("a commit title reads as the design it is about", () => {
  assert.equal(conceptTitle("fix: show boxes, not units, on card (#AT-3160)"), "Show boxes, not units, on card");
  assert.equal(conceptTitle("feat(cart)!: new checkout (#12)"), "New checkout");
  assert.equal(conceptTitle("Fast checkout: three steps"), "Fast checkout: three steps");
  assert.equal(conceptTitle("Fast checkout (v2)"), "Fast checkout (v2)");
});

test("slim screens keep the image and drop what only the comparison needs", () => {
  const f = [{ key: "a", title: "A", steps: [{ key: "s", title: "S", assets: [{ id: "1", kind: "image", pathname: "x", name: "x", contentType: "image/png", origin: "manual", width: 2, height: 4, texts: [] }] }] }] as unknown as Flow[];
  assert.deepEqual(slimFlows(f)[0].steps[0], { key: "s", title: "S", shot: { id: "1", pathname: "x", width: 2, height: 4 } });
});

test("a version opens its artifact: web links only, named when nobody did", () => {
  assert.deepEqual(
    linksOf({ liveUrl: undefined, previews: [{ kind: "web", label: "", url: "https://claude.ai/artifact/abc" }, { kind: "web", label: "Plan B", url: "https://www.figma.com/x" }, { kind: "qr", label: "x", url: "exp://1" }, { kind: "web", label: "bad", url: "ftp://x" }] }),
    [{ label: "Artifact", url: "https://claude.ai/artifact/abc" }, { label: "Plan B", url: "https://www.figma.com/x" }],
  );
  assert.equal(linkName("https://www.figma.com/design/1"), "Figma");
  assert.equal(linkName("https://notclaude.ai/x"), "notclaude.ai");
});
