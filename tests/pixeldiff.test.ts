import assert from "node:assert/strict";
import { test } from "node:test";
import { alignRows, alignedDiff } from "../src/lib/pixeldiff";

const W = 96;
/** An image made of rows; each row is a colour (0 = white) with a "text" pattern. */
function img(rows: number[]) {
  const d = new Uint8ClampedArray(W * rows.length * 4);
  rows.forEach((c, y) => {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const ink = c && x % 7 < 4 && x > 10 && x < 80;
      const v = ink ? (c * 37) % 200 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  });
  return d;
}
const page = (n: number) => Array.from({ length: n }, (_, i) => (Math.floor(i / 6) % 3 === 0 ? 0 : 1 + (i % 50)));

test("identical screenshots: no zones", () => {
  const p = page(300);
  const r = alignedDiff(img(p), p.length, img(p), p.length, W)!;
  assert.equal(r.boxes.length, 0);
  assert.equal(r.pct, 0);
});

test("space inserted in the middle: only the new space is a zone", () => {
  const a = page(300);
  const b = [...a.slice(0, 150), ...Array(24).fill(0), ...a.slice(150)];
  const r = alignedDiff(img(a), a.length, img(b), b.length, W)!;
  assert.equal(r.boxes.length, 1, JSON.stringify(r.boxes));
  const [z] = r.boxes;
  assert.ok(z.y * b.length >= 140 && (z.y + z.h) * b.length <= 186, JSON.stringify(z));
  assert.ok(r.moved > 100, "rows below moved");
});

test("a changed block is found and content below that moved is not", () => {
  const a = page(300);
  const b = [...a.slice(0, 60), ...Array(10).fill(99), ...a.slice(60)];
  const r = alignedDiff(img(a), a.length, img(b), b.length, W)!;
  assert.equal(r.boxes.length, 1);
  assert.ok(r.boxes[0].y * b.length < 75);
});

test("row alignment maps moved rows", () => {
  const a = Uint32Array.from([1, 2, 3, 4, 5]);
  const b = Uint32Array.from([1, 2, 9, 9, 3, 4, 5]);
  assert.deepEqual([...alignRows(a, b)!], [0, 1, -1, -1, 2, 3, 4]);
  assert.deepEqual([...alignRows(Uint32Array.from([1, 7, 2]), Uint32Array.from([1, 2]))!], [0, 2]);
});
