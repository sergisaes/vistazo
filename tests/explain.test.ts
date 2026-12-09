import assert from "node:assert/strict";
import { test } from "node:test";
import { changeText, explain } from "../src/lib/explain";

// The header of a real screen: a title, a subtitle that changed, a close icon.
const before = [
  { t: "Descargar", x: 0.12, y: 0.06, w: 0.18, h: 0.02 },
  { t: "Escanear bultos", x: 0.33, y: 0.062, w: 0.21, h: 0.016 },
  { t: "Cerrar", x: 0.86, y: 0.05, w: 0.08, h: 0.04 },
];
const after = [
  { t: "Descargar", x: 0.12, y: 0.06, w: 0.18, h: 0.02 },
  { t: "Registro de cajas", x: 0.33, y: 0.062, w: 0.24, h: 0.016 },
  { t: "Cerrar", x: 0.86, y: 0.05, w: 0.08, h: 0.04 },
];

test("a changed text says from what to what, and its zone covers the whole text", () => {
  // The pixel diff found only the middle of the subtitle.
  const r = explain([{ x: 0.36, y: 0.063, w: 0.15, h: 0.012 }], before, after);
  assert.equal(r.zones.length, 1);
  assert.deepEqual(r.what[0], { kind: "text", from: "Escanear bultos", to: "Registro de cajas" });
  const z = r.zones[0];
  assert.ok(z.x < 0.33 && z.x + z.w > 0.57, "the zone holds the longer text, with air on both sides");
  assert.ok(z.x > 0.3, "and does not swallow the title next to it");
  assert.equal(changeText(r.what[0]), "“Escanear bultos” → “Registro de cajas”");
});

test("the same text that looks different, an icon, and nothing known", () => {
  const r = explain([{ x: 0.87, y: 0.055, w: 0.05, h: 0.03 }], before, after);
  assert.deepEqual(r.what[0], { kind: "look", on: "Cerrar" });
  const icon = explain([{ x: 0.5, y: 0.5, w: 0.05, h: 0.03 }], before, after);
  assert.equal(changeText(icon.what[0]), "Icon or image changed");
  assert.deepEqual(explain([{ x: 0.5, y: 0.5, w: 0.05, h: 0.03 }]).what, []);
});

test("new and removed text, and zones that end up on the same element merge", () => {
  const added = explain([{ x: 0.1, y: 0.5, w: 0.3, h: 0.02 }], [], [{ t: "Nuevo aviso", x: 0.1, y: 0.5, w: 0.3, h: 0.02 }]);
  assert.deepEqual(added.what[0], { kind: "added", to: "Nuevo aviso" });
  const two = explain(
    [
      { x: 0.33, y: 0.063, w: 0.05, h: 0.012 },
      { x: 0.5, y: 0.063, w: 0.05, h: 0.012 },
    ],
    before,
    after,
  );
  assert.equal(two.zones.length, 1);
});
