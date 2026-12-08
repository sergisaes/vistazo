// Drawings on a screenshot (pen, box, arrow): shared by the web, the server image and the
// agent's prompt. Coordinates are fractions 0..1 of the screenshot.
import type { Mark } from "./model";

export const MARK_COLOR = "#e11d48";

const pairs = (pts: number[]) => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) out.push([pts[i], pts[i + 1]]);
  return out;
};

/** Drops points closer than `min` to the previous one: a freehand stroke stays light. */
export function simplify(pts: number[], min = 0.004) {
  const ps = pairs(pts);
  if (ps.length < 3) return pts;
  const out: [number, number][] = [ps[0]];
  for (const p of ps.slice(1, -1)) {
    const [lx, ly] = out[out.length - 1];
    if (Math.hypot(p[0] - lx, p[1] - ly) >= min) out.push(p);
  }
  out.push(ps[ps.length - 1]);
  return out.flat().map((v) => Math.round(v * 10000) / 10000);
}

/** Bounding box of a mark, in fractions. */
export function boundsOf(m: Mark) {
  const ps = pairs(m.pts);
  const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const pc = (v: number) => `${Math.round(v * 100)}%`;
const area = (b: ReturnType<typeof boundsOf>) => `${pc(b.x0)}–${pc(b.x1)} across, ${pc(b.y0)}–${pc(b.y1)} down`;

/** Plain words for the agent: "box around 10–40% across, 20–30% down". */
export function describeMarks(marks: Mark[] = []) {
  return marks.map((m) => {
    if (m.kind === "arrow") return `arrow from ${pc(m.pts[0])} across, ${pc(m.pts[1])} down, pointing at ${pc(m.pts[2])} across, ${pc(m.pts[3])} down`;
    return `${m.kind === "box" ? "box around" : "freehand mark over"} ${area(boundsOf(m))}`;
  });
}

/** SVG path for a mark in a w×h space (the web uses w=h=1 with a scaled viewBox, the server pixels). */
export function markPath(m: Mark, w: number, h: number) {
  const ps = pairs(m.pts).map(([x, y]) => [x * w, y * h] as const);
  const f = (n: number) => Math.round(n * 10) / 10;
  if (m.kind === "box") {
    const [[ax, ay], [bx, by]] = ps;
    const x = Math.min(ax, bx), y = Math.min(ay, by), X = Math.max(ax, bx), Y = Math.max(ay, by);
    return `M${f(x)} ${f(y)}H${f(X)}V${f(Y)}H${f(x)}Z`;
  }
  if (m.kind === "arrow") {
    const [[ax, ay], [bx, by]] = ps;
    const ang = Math.atan2(by - ay, bx - ax), len = Math.max(10, Math.min(0.06 * Math.max(w, h), Math.hypot(bx - ax, by - ay) * 0.4));
    const l = [bx - len * Math.cos(ang - 0.45), by - len * Math.sin(ang - 0.45)], r = [bx - len * Math.cos(ang + 0.45), by - len * Math.sin(ang + 0.45)];
    return `M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}M${f(l[0])} ${f(l[1])}L${f(bx)} ${f(by)}L${f(r[0])} ${f(r[1])}`;
  }
  return ps.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("");
}

/** The marks (and the comment's pin) as an SVG overlay of w×h pixels, for the server image. */
export function marksSvg(marks: Mark[], w: number, h: number, pin?: { x: number; y: number; n: number | string }) {
  const sw = Math.max(3, Math.round(Math.max(w, h) / 220));
  const r = Math.max(12, Math.round(Math.min(w, h) / 28));
  const paths = marks
    .map((m) => `<path d="${markPath(m, w, h)}" fill="${m.kind === "box" ? MARK_COLOR : "none"}" fill-opacity="0.08" stroke="${MARK_COLOR}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join("");
  const p = pin
    ? `<circle cx="${pin.x * w}" cy="${pin.y * h}" r="${r}" fill="${MARK_COLOR}" stroke="#fff" stroke-width="${Math.max(2, sw - 1)}"/><text x="${pin.x * w}" y="${pin.y * h + r * 0.36}" font-size="${Math.round(r * 1.05)}" font-family="system-ui, sans-serif" font-weight="700" fill="#fff" text-anchor="middle">${String(pin.n).replace(/[^0-9a-z]/gi, "")}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${paths}${p}</svg>`;
}
