// Says in words what changed in each zone, from the text on screen at capture time
// (uiautomator on Android, the DOM on the web), and widens each zone to the whole
// element it touches so a box never cuts a word in half.
//
// Pure functions: no I/O, testable in Node.

import type { Change, TextNode, Zone } from "./model";

const area = (z: Zone) => z.w * z.h;
const cross = (a: Zone, b: Zone) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
const union = (a: Zone, b: Zone): Zone => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const pad = (z: Zone, px: number, py: number): Zone => {
  const x = Math.max(0, z.x - px), y = Math.max(0, z.y - py);
  return { x, y, w: Math.min(1, z.x + z.w + px) - x, h: Math.min(1, z.y + z.h + py) - y };
};
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** Text elements a zone touches: at least a quarter of the element inside the zone. */
function touched(z: Zone, texts: TextNode[]) {
  const seen = new Set<string>();
  return texts.filter((t) => {
    if (area(t) > 0.2 || cross(z, t) < area(t) * 0.25) return false;
    const k = norm(t.t);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

function describe(before: string[], after: string[]): Change {
  const gone = before.filter((t) => !after.includes(t));
  const added = after.filter((t) => !before.includes(t));
  if (gone.length && added.length) return { kind: "text", from: short(gone.join(" · ")), to: short(added.join(" · ")) };
  if (added.length) return { kind: "added", to: short(added.join(" · ")) };
  if (gone.length) return { kind: "removed", from: short(gone.join(" · ")) };
  return { kind: "look", ...(after[0] ? { on: short(after[0]) } : {}) };
}

/**
 * Zones widened to the elements they touch (and a little air so the outline never sits
 * on a letter), merged when they now overlap, each with what changed in it.
 */
export function explain(zones: Zone[], before: TextNode[] = [], after: TextNode[] = []): { zones: Zone[]; what: Change[] } {
  let out = zones.map((z) => {
    let g = pad(z, 0.008, 0.004);
    for (const t of [...touched(g, after), ...touched(g, before)]) g = union(g, t);
    return pad(g, 0.008, 0.004);
  });
  // Widening can make two zones overlap: one element, one zone.
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++)
      for (let j = i + 1; j < out.length && !merged; j++)
        if (cross(out[i], out[j]) > 0) {
          out[i] = union(out[i], out[j]);
          out.splice(j, 1);
          merged = true;
        }
  }
  out = out.sort((a, b) => a.y - b.y || a.x - b.x);
  const texts = (z: Zone, list: TextNode[]) => touched(z, list).map((t) => norm(t.t));
  const known = before.length > 0 || after.length > 0;
  return { zones: out, what: known ? out.map((z) => describe(texts(z, before), texts(z, after))) : [] };
}

/** One line for people: "Escanear bultos" → "Registro de cajas". */
export function changeText(c: Change) {
  if (c.kind === "text") return `“${c.from}” → “${c.to}”`;
  if (c.kind === "added") return `New: “${c.to}”`;
  if (c.kind === "removed") return `Removed: “${c.from}”`;
  return c.on ? `Looks different: “${c.on}”` : "Icon or image changed";
}
