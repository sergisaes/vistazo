import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { buildPage, marksToPercent, normalizeReview, renderPage } from "../cli/lib/page.mjs";

const one = (screen: object, more: object = {}) => ({ title: "T", flows: [{ screens: [{ key: "a", ...screen }] }], ...more });

test("the kind comes from the screenshots, and is asked for when they do not tell", () => {
  const kind = (s: object) => normalizeReview(one(s)).flows[0].screens[0].kind;
  assert.equal(kind({ shots: { now: "n.png" } }), "new");
  assert.equal(kind({ shots: { before: "b.png", now: "n.png" } }), "changed");
  assert.equal(kind({ kind: "changed", shots: { now: "n.png" } }), "changed");
  assert.throws(() => kind({ shots: { before: "b.png" } }), /say "kind"/);
  assert.throws(() => kind({ kind: "removed", shots: { before: "b.png", now: "n.png" } }), /later screenshot/);
});

test("bad input is refused", () => {
  assert.throws(() => normalizeReview(one({ shots: { v9: "x.png" } })), /not in "versions"/);
  assert.throws(() => normalizeReview(one({ key: "A b", shots: { now: "x.png" } })), /screen key/);
  assert.throws(() => normalizeReview(one({ shots: { now: "x.png" } }, { links: [{ label: "x", url: "javascript:alert(1)" }] })), /only https/);
  assert.throws(() => normalizeReview(one({ shots: { now: "x.png" } }, { theme: { accent: "red;}" } })), /color/);
});

test("marks follow the crop and never leave it", () => {
  assert.deepEqual(marksToPercent([[0, 100, 50, 100]], [0, 100, 100, 200]), [[0, 0, 50, 50]]);
  assert.deepEqual(marksToPercent([[0, 50, 200, 100]], [0, 100, 100, 200]), [[0, 0, 100, 25]]);
  assert.deepEqual(marksToPercent([[0, 0, 10, 10]], [0, 100, 100, 200]), []);
});

test("review text cannot break out of the page", async () => {
  const evil = "</script><img src=x onerror=alert(1)>{{DATA}}$&";
  const template = await readFile(new URL("../cli/lib/page.template.html", import.meta.url), "utf8");
  const html = renderPage(normalizeReview({ ...one({ note: evil, shots: { now: "x.png" } }), title: evil }), template);
  assert.ok(!html.includes("<img src=x"));
  const data = /id="data">(.*?)<\/script>/.exec(html)![1];
  assert.equal(JSON.parse(data).flows[0].screens[0].note, evil);
});

test("builds a folder with the cropped images", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vistazo-page-"));
  await sharp({ create: { width: 100, height: 200, channels: 3, background: "#abc" } }).png().toFile(path.join(dir, "n.png"));
  const file = path.join(dir, "review.json");
  await writeFile(file, JSON.stringify(one({ shots: { now: "n.png" } }, { crops: { "100x200": [0, 20, 100, 180] } })));
  const r = await buildPage(file, path.join(dir, "out"));
  assert.equal(r.files.length, 2);
  const m = await sharp(path.join(dir, "out", r.files[1])).metadata();
  assert.deepEqual([m.width, m.height], [100, 180]);
});

test("journeys: reuse the screens, in order, and give every screenshot a lasting name", () => {
  const base = one({ shots: { before: "b.png", now: "n.png" } });
  const r = normalizeReview({ ...base, changes: [{ text: "x", screen: "a" }], journeys: [{ key: "j", before: [{ screen: "a" }], now: [{ screen: "a" }, { key: "photo", title: "Photo", shot: "p.png" }, { title: "Sign" }] }] });
  assert.deepEqual(r.journeys[0].before.map((s: { id: string }) => s.id), ["a/before"]);
  assert.deepEqual(r.journeys[0].now.map((s: { id?: string }) => s.id), ["a/now", "j.now.photo", undefined]);
  assert.throws(() => normalizeReview({ ...base, journeys: [{ key: "j", now: [{ screen: "zz" }] }] }), /no screen "zz"/);
  assert.throws(() => normalizeReview({ ...base, journeys: [{ key: "j", now: [{ title: "Photo", shot: "p.png" }] }] }), /its own "key"/);
  assert.throws(() => normalizeReview({ ...base, changes: [{ text: "x", screen: "zz" }] }), /no screen "zz"/);
});

test("what is under a mask does not reach the page", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vistazo-page-"));
  await sharp({ create: { width: 100, height: 200, channels: 3, background: "#ff0000" } }).png().toFile(path.join(dir, "n.png"));
  const file = path.join(dir, "review.json");
  await writeFile(file, JSON.stringify(one({ shots: { now: { src: "n.png", mask: [[0, 0, 100, 100]] } } })));
  const r = await buildPage(file, path.join(dir, "out"));
  const { data, info } = await sharp(path.join(dir, "out", r.files[1])).raw().toBuffer({ resolveWithObject: true });
  const at = (y: number) => data[(y * info.width + 50) * info.channels];
  assert.ok(at(50) < 160 && at(150) > 240);
});
