"use client";
// Pairing and comparing screenshots between two sets of flows (a version, the base
// branch, or "before this review"). Used by the Changes view and the review's overview.
import { useEffect, useMemo, useRef, useState } from "react";
import { fileUrl } from "@/lib/client";
import type { Asset, Flow } from "@/lib/model";
import { alignedDiff } from "@/lib/pixeldiff";

export type Pair = { flow: string; step: string; key: string; before?: Asset; after?: Asset };
export type Box = { x: number; y: number; w: number; h: number }; // fractions 0..1 of the "now" image
export type Result = { pct: number; boxes: Box[]; note?: string } | { error: string };

export type Shots = { flows: Flow[] };
export const rk = (p: Pair) => `${p.before?.pathname}|${p.after?.pathname}`;

/** Pairs screenshots by flow/step (stable keys) between two versions. */
export function pairs(prev: Shots, cur: Shots, withGone = true): Pair[] {
  const img = (s?: { assets: Asset[] }) => s?.assets.find((a) => a.kind === "image");
  const out: Pair[] = [];
  const seen = new Set<string>();
  for (const f of cur.flows)
    for (const s of f.steps) {
      const ps = prev.flows.find((x) => x.key === f.key)?.steps.find((x) => x.key === s.key);
      const k = `${f.key}/${s.key}`;
      seen.add(k);
      if (img(s) || img(ps)) out.push({ flow: f.title, step: s.title, key: k, before: img(ps), after: img(s) });
    }
  if (withGone)
  for (const f of prev.flows)
    for (const s of f.steps) {
      const k = `${f.key}/${s.key}`;
      if (!seen.has(k) && img(s)) out.push({ flow: f.title, step: s.title, key: k, before: img(s) });
    }
  return out;
}

function load(src: string) {
  return new Promise<HTMLImageElement>((ok, ko) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = ko;
    i.src = src;
  });
}

const W = 320; // working width: fast and enough to find zones
const CELL = 8;

/**
 * Compares two screenshots at low resolution and returns ZONES that change (rectangles),
 * not a sea of red pixels. Nearby cells are grouped into one zone.
 */
async function compare(before: Asset, after: Asset): Promise<Result> {
  const [a, b] = await Promise.all([load(fileUrl(before.pathname)), load(fileUrl(after.pathname))]);
  const r = diff(a, b);
  return "error" in r ? r : { ...r, boxes: r.boxes.filter((z) => !inStatusBar(z, b)) };
}

/** A phone's status bar (clock, battery, notifications) changes in every capture: not a change. */
const inStatusBar = (z: Box, img: HTMLImageElement) => img.naturalHeight / img.naturalWidth > 1.6 && z.y < 0.035 && z.y + z.h <= 0.06;

function diff(a: HTMLImageElement, b: HTMLImageElement): Result {
  // Same width: align rows so content that only moved is not marked (see pixeldiff.ts).
  if (a.naturalWidth === b.naturalWidth) {
    const k = a.naturalWidth * Math.max(a.naturalHeight, b.naturalHeight) > 8e6 ? 2 : 1;
    const w = Math.floor(a.naturalWidth / k);
    const pixels = (img: HTMLImageElement) => {
      const h = Math.floor(img.naturalHeight / k);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const x = c.getContext("2d", { willReadFrequently: true })!;
      x.drawImage(img, 0, 0, w, h);
      return { d: x.getImageData(0, 0, w, h).data, h };
    };
    const A = pixels(a), B = pixels(b);
    const r = alignedDiff(A.d, A.h, B.d, B.h, w);
    if (r) {
      const px = Math.abs(a.naturalHeight - b.naturalHeight);
      const note = r.moved > 0 ? `Some content moved${px ? ` (the screen is ${px}px ${b.naturalHeight > a.naturalHeight ? "taller" : "shorter"})` : ""}: what only moved is not marked.` : undefined;
      return { pct: r.pct, boxes: r.boxes, note };
    }
  }
  return compareScaled(a, b);
}

/** Fallback for screenshots of different widths or too different to align: compare scaled down. */
function compareScaled(a: HTMLImageElement, b: HTMLImageElement): Result {
  const s = W / b.naturalWidth;
  const Hb = Math.max(1, Math.round(b.naturalHeight * s));
  const H = Math.max(Hb, Math.round(a.naturalHeight * (W / a.naturalWidth)));
  const draw = (img: HTMLImageElement) => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, W, H);
    x.drawImage(img, 0, 0, W, Math.round(img.naturalHeight * (W / img.naturalWidth)));
    return x.getImageData(0, 0, W, H).data;
  };
  const A = draw(a), B = draw(b);
  const cols = Math.ceil(W / CELL), rows = Math.ceil(H / CELL);
  const hits = new Uint16Array(cols * rows);
  let changed = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 60) {
        changed++;
        hits[Math.floor(y / CELL) * cols + Math.floor(x / CELL)]++;
      }
    }
  const on = new Uint8Array(cols * rows);
  for (let i = 0; i < on.length; i++) on[i] = hits[i] > CELL * CELL * 0.04 ? 1 : 0;
  // Group active cells (neighbours 2 cells apart or less) into zones.
  const seen = new Uint8Array(cols * rows);
  const boxes: Box[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    let x0 = cols, y0 = rows, x1 = 0, y1 = 0, n = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const cx = j % cols, cy = Math.floor(j / cols);
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy); n++;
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
    if (n < 2) continue;
    // Coordinates relative to the "now" screenshot (the zones are drawn on it).
    const top = Math.min(1, (y0 * CELL) / Hb), bottom = Math.min(1, ((y1 + 1) * CELL) / Hb);
    if (bottom > top) boxes.push({ x: (x0 * CELL) / W, y: top, w: Math.min(1, ((x1 + 1) * CELL) / W) - (x0 * CELL) / W, h: bottom - top });
  }
  boxes.sort((p, q) => p.y - q.y || p.x - q.x);
  const note =
    Math.abs(a.naturalWidth / a.naturalHeight - b.naturalWidth / b.naturalHeight) > 0.02 ? `The screen changed size (${a.naturalWidth}×${a.naturalHeight} to ${b.naturalWidth}×${b.naturalHeight}).` : undefined;
  return { pct: (changed / (W * H)) * 100, boxes, note };
}



/** Compares every pair (two at a time, so the page does not freeze). Results are keyed by the pair of files. */
export function useComparisons(ps: Pair[]) {
  const [results, setResults] = useState<Record<string, Result>>({});
  const done = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    const queue = ps.filter((p) => p.before && p.after && !done.current.has(rk(p)));
    const work = async () => {
      while (alive && queue.length) {
        const p = queue.shift()!;
        const r = await compare(p.before!, p.after!).catch(() => ({ error: "Could not load the screenshots." }));
        if (alive) {
          done.current.add(rk(p));
          setResults((x) => ({ ...x, [rk(p)]: r }));
        }
        await new Promise((ok) => setTimeout(ok, 0));
      }
    };
    void Promise.all([work(), work()]);
    return () => {
      alive = false;
    };
  }, [ps]);
  return results;
}

export type Status = "changed" | "same" | "new" | "gone" | "pending" | "error";
export function statusOf(p: Pair, results: Record<string, Result>): Status {
  if (!p.before) return "new";
  if (!p.after) return "gone";
  const r = results[rk(p)];
  if (!r) return "pending";
  if ("error" in r) return "error";
  return r.boxes.length ? "changed" : "same";
}

/** Portrait screenshot (a phone)? From its size, or from the app's platform when unknown. */
export function isPortrait(a: Asset | undefined, mobileApp: boolean) {
  if (a?.width && a?.height) return a.height / a.width > 1.3;
  return mobileApp;
}

export const useStablePairs = (from: Shots | null, cur: Shots, withGone: boolean) => useMemo(() => (from ? pairs(from, cur, withGone) : []), [from, cur, withGone]);
