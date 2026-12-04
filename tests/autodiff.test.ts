import assert from "node:assert/strict";
import { test } from "node:test";
import { screenChecks } from "../src/lib/checks";
import type { Asset, Revision } from "../src/lib/model";
import { pairs } from "../src/lib/pairs";
import { inStatusBar, plainDiff } from "../src/lib/pixeldiff";

const img = (p: string): Asset => ({ id: p, kind: "image", pathname: p, name: p, contentType: "image/png", origin: "manual" });
const flows = (...k: [string, string][]) => [{ key: "f", title: "F", steps: k.map(([key, p]) => ({ key, title: key.toUpperCase(), assets: [img(p)] })) }];

test("pairs: by flow/step key; gone screens only when asked", () => {
  const before = { flows: flows(["a", "a0"], ["b", "b0"]) };
  const after = { flows: flows(["a", "a1"], ["c", "c1"]) };
  assert.deepEqual(pairs(before, after).map((p) => [p.key, p.before?.pathname, p.after?.pathname]), [
    ["f/a", "a0", "a1"],
    ["f/c", undefined, "c1"],
    ["f/b", "b0", undefined],
  ]);
  assert.equal(pairs(before, after, false).length, 2);
});

test("plainDiff: a changed block becomes one zone", () => {
  const W = 64, H = 64;
  const A = new Uint8ClampedArray(W * H * 4).fill(255);
  const B = A.slice();
  for (let y = 20; y < 30; y++) for (let x = 10; x < 40; x++) B.set([0, 0, 0, 255], (y * W + x) * 4);
  const r = plainDiff(A, B, W, H, H);
  assert.equal(r.boxes.length, 1);
  const z = r.boxes[0];
  assert.ok(z.y <= 20 / H && z.y + z.h >= 30 / H && z.x <= 10 / W);
});

test("status bar zones of a phone are ignored, not on a desktop", () => {
  assert.equal(inStatusBar({ x: 0, y: 0.01, w: 0.2, h: 0.02 }, 1080, 2400), true);
  assert.equal(inStatusBar({ x: 0, y: 0.01, w: 0.2, h: 0.02 }, 1440, 900), false);
  assert.equal(inStatusBar({ x: 0, y: 0.2, w: 0.2, h: 0.02 }, 1080, 2400), false);
});

test("screenChecks: one check per changed or new screen", () => {
  const r = {
    flows: flows(["a", "a1"], ["c", "c1"], ["d", "d1"]),
    diff: {
      against: "base",
      label: "develop",
      at: 0,
      changed: 1,
      added: 1,
      removed: 0,
      same: 1,
      screens: [
        { key: "f/a", status: "changed", zones: [{ x: 0, y: 0, w: 1, h: 1 }], pct: 1, after: "a1" },
        { key: "f/c", status: "new", zones: [], pct: 0, after: "c1" },
        { key: "f/d", status: "same", zones: [], pct: 0, after: "d1" },
      ],
    },
  } as unknown as Revision;
  assert.deepEqual(screenChecks(r).map((c) => [c.id, c.title, c.zones]), [
    ["s_f__a", "A", 1],
    ["s_f__c", "C", 0],
  ]);
});
