import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore plain ESM module of the CLI, no types (needed or not depending on allowJs)
import { imageSize } from "../cli/lib/core.mjs";

test("PNG size", () => {
  const b = Buffer.alloc(32);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(1080, 16);
  b.writeUInt32BE(2400, 20);
  assert.deepEqual(imageSize(b), { width: 1080, height: 2400 });
});

test("JPEG size, after an APP0 segment", () => {
  const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x01, 0x68, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = Buffer.from([0xff, 0xd8, ...app0, ...sof0]);
  assert.deepEqual(imageSize(b), { width: 360, height: 800 });
});

test("unknown format: no size", () => assert.deepEqual(imageSize(Buffer.from("hello world, not an image")), {}));
