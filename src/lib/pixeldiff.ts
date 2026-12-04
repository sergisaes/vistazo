// Screenshot diff that tolerates content moving up or down.
//
// Each pixel row is hashed and the rows of both screenshots are aligned with Myers'
// diff (the algorithm behind `git diff`, with rows of pixels instead of lines). A row
// that only moved is "the same"; what remains (inserted, removed or changed rows) is
// compared pixel by pixel to find which columns changed, and nearby changes are grouped
// into numbered zones. So adding space under a button marks the new space, not the
// whole page below it.
//
// Pure functions over RGBA arrays: no DOM, testable in Node.

export type Box = { x: number; y: number; w: number; h: number }; // fractions 0..1 of the "now" image
export type PixelDiff = { pct: number; boxes: Box[]; moved: number };

/** Hash of each row, slightly quantised so invisible noise does not break matches. */
export function rowHashes(data: Uint8ClampedArray, w: number, h: number) {
  const out = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    let x = 2166136261 >>> 0;
    const base = y * w * 4;
    for (let i = 0; i < w * 4; i += 4) {
      x = Math.imul(x ^ (data[base + i] >> 3), 16777619);
      x = Math.imul(x ^ (data[base + i + 1] >> 3), 16777619);
      x = Math.imul(x ^ (data[base + i + 2] >> 3), 16777619);
    }
    out[y] = x >>> 0;
  }
  return out;
}

/**
 * Aligns rows of `a` (before) and `b` (now). Returns, for each row of b, the matching
 * row of a or -1. Null if the screens are too different to align (then: plain diff).
 */
export function alignRows(a: Uint32Array, b: Uint32Array, maxD = 1200): Int32Array | null {
  const out = new Int32Array(b.length).fill(-1);
  // Common head and tail first: most changes are in the middle and this is O(n).
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) out[s] = s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) out[--eb] = --ea;
  const A = a.subarray(s, ea), B = b.subarray(s, eb);
  const n = A.length, m = B.length;
  if (!n || !m) return out;

  const max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let done = false;
  for (let d = 0; d <= max && !done; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2)); // v[k] for k in [-d-1, d+1]
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        done = true;
        break;
      }
    }
  }
  if (!done) return null;

  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const t = trace[d];
    const at = (k: number) => t[k + d + 1];
    const k = x - y;
    const pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = d === 0 ? 0 : at(pk);
    const py = px - pk;
    while (x > px && y > py) {
      x--;
      y--;
      out[s + y] = s + x;
    }
    if (d > 0) {
      x = px;
      y = py;
    }
  }
  return out;
}

const differs = (A: Uint8ClampedArray, i: number, B: Uint8ClampedArray, j: number) =>
  Math.abs(A[i] - B[j]) + Math.abs(A[i + 1] - B[j + 1]) + Math.abs(A[i + 2] - B[j + 2]) > 60;

/** Diff of two same-width screenshots (RGBA). Null if they can't be aligned. */
export function alignedDiff(A: Uint8ClampedArray, hA: number, B: Uint8ClampedArray, hB: number, w: number): PixelDiff | null {
  const map = alignRows(rowHashes(A, w, hA), rowHashes(B, w, hB));
  if (!map) return null;
  const cell = Math.max(8, Math.round(w / 48));
  const cols = Math.ceil(w / cell), rows = Math.ceil(hB / cell);
  const hits = new Uint32Array(cols * rows);
  let changed = 0, moved = 0, lastOff = 0, lastA = -1;
  const mark = (x: number, y: number) => {
    changed++;
    hits[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
  };
  for (let y = 0; y < hB; y++) {
    const ay = map[y];
    if (ay >= 0) {
      // Rows of `a` skipped since the last match were removed: mark a thin line here.
      if (ay > lastA + 1) for (let x = 0; x < w; x += 2) mark(x, y);
      if (ay !== y) moved++;
      lastOff = ay - y;
      lastA = ay;
      continue;
    }
    // Inserted or changed row: compare with the row it lines up with in `a`.
    const ref = y + lastOff;
    const bi = y * w * 4;
    if (ref < 0 || ref >= hA) {
      for (let x = 0; x < w; x++) mark(x, y);
      continue;
    }
    const ai = ref * w * 4;
    let any = false;
    for (let x = 0; x < w; x++)
      if (differs(A, ai + x * 4, B, bi + x * 4)) {
        mark(x, y);
        any = true;
      }
    // Pure insertion of blank space looks identical to the row above it in `a`: still a change.
    if (!any && map[y] < 0 && ref === lastA) for (let x = 0; x < w; x += 4) mark(x, y);
  }
  const on = new Uint8Array(cols * rows);
  for (let i = 0; i < on.length; i++) on[i] = hits[i] > cell * cell * 0.03 ? 1 : 0;
  const boxes = groupCells(on, cols, rows).map((g) => {
    const x0 = (g.x0 * cell) / w, y0 = (g.y0 * cell) / hB;
    return { x: x0, y: y0, w: Math.min(1, ((g.x1 + 1) * cell) / w) - x0, h: Math.min(1, ((g.y1 + 1) * cell) / hB) - y0 };
  });
  return { pct: (changed / (w * hB)) * 100, boxes, moved };
}

/** Groups active cells (neighbours up to 2 cells apart) into rectangles, top to bottom. */
export function groupCells(on: Uint8Array, cols: number, rows: number, minCells = 1) {
  const seen = new Uint8Array(cols * rows);
  const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    let x0 = cols, y0 = rows, x1 = 0, y1 = 0, n = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const cx = j % cols, cy = Math.floor(j / cols);
      x0 = Math.min(x0, cx);
      y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx);
      y1 = Math.max(y1, cy);
      n++;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const k = ny * cols + nx;
          if (on[k] && !seen[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
    }
    if (n >= minCells) out.push({ x0, y0, x1, y1 });
  }
  return out.sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
}

/**
 * Plain diff of two RGBA images already drawn at the same size (W×H). Used when the
 * screenshots have different widths or can't be aligned: both are scaled to the width of
 * the "now" one first. `hNow` is the height of the "now" image inside H (the rest is padding).
 */
export function plainDiff(A: Uint8ClampedArray, B: Uint8ClampedArray, W: number, H: number, hNow: number, cell = 8): Omit<PixelDiff, "moved"> {
  const cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  const hits = new Uint16Array(cols * rows);
  let changed = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (differs(A, i, B, i)) {
        changed++;
        hits[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
      }
    }
  const on = new Uint8Array(cols * rows);
  for (let i = 0; i < on.length; i++) on[i] = hits[i] > cell * cell * 0.04 ? 1 : 0;
  const boxes: Box[] = [];
  for (const g of groupCells(on, cols, rows, 2)) {
    const top = Math.min(1, (g.y0 * cell) / hNow), bottom = Math.min(1, ((g.y1 + 1) * cell) / hNow);
    if (bottom > top) boxes.push({ x: (g.x0 * cell) / W, y: top, w: Math.min(1, ((g.x1 + 1) * cell) / W) - (g.x0 * cell) / W, h: bottom - top });
  }
  return { pct: (changed / (W * H)) * 100, boxes };
}

/** A phone's status bar (clock, battery, notifications) changes in every capture: not a change. */
export const inStatusBar = (z: Box, w: number, h: number) => h / w > 1.6 && z.y < 0.035 && z.y + z.h <= 0.06;

/** Working size for the plain diff: fast and enough to find zones. */
export const PLAIN_W = 320;

export const movedNote = (moved: number, hA: number, hB: number) => {
  const px = Math.abs(hA - hB);
  return moved > 0 ? `Some content moved${px ? ` (the screen is ${px}px ${hB > hA ? "taller" : "shorter"})` : ""}: what only moved is not marked.` : undefined;
};
export const sizeNote = (wA: number, hA: number, wB: number, hB: number) =>
  Math.abs(wA / hA - wB / hB) > 0.02 ? `The screen changed size (${wA}×${hA} to ${wB}×${hB}).` : undefined;
