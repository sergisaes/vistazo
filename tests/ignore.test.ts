import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { diffImages } from "../src/lib/visualdiff";

// A phone-sized screen with a block of "content" at a given place.
const screen = (blockY: number, fill = "#111827") =>
  sharp({ create: { width: 360, height: 780, channels: 3, background: "#ffffff" } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="780"><rect x="20" y="${blockY}" width="200" height="40" fill="${fill}"/><rect x="20" y="600" width="300" height="60" fill="#2563eb"/></svg>`), top: 0, left: 0 }])
    .png()
    .toBuffer();

test("ignored areas never count as a change", async () => {
  const [a, b] = await Promise.all([screen(200), screen(200, "#dc2626")]);
  const seen = await diffImages(a, b);
  assert.equal(seen.zones.length, 1);
  const masked = await diffImages(a, b, [{ x: 0.03, y: 0.24, w: 0.6, h: 0.08 }]);
  assert.equal(masked.zones.length, 0);
});

test("a change outside the ignored area is still found", async () => {
  const [a, b] = await Promise.all([screen(200), screen(200, "#dc2626")]);
  const d = await diffImages(a, b, [{ x: 0, y: 0.7, w: 1, h: 0.2 }]);
  assert.equal(d.zones.length, 1);
});
