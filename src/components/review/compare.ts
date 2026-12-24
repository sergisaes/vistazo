"use client";
// Pairing and comparing screenshots between two sets of flows (a version, the base
// branch, or "before this review"). Used by the Changes view and the review's overview.
import { useEffect, useMemo, useRef, useState } from "react";
import { fileUrl } from "@/lib/client";
import type { Asset, Change, Revision } from "@/lib/model";
import { pairs, type Pair, type Shots } from "@/lib/pairs";
import { alignedDiff, inStatusBar, movedNote, plainDiff, PLAIN_W, sizeNote } from "@/lib/pixeldiff";

export type { Pair, Shots };
export { pairs };
export type Box = { x: number; y: number; w: number; h: number }; // fractions 0..1 of the "now" image
export type Result = { pct: number; boxes: Box[]; note?: string; what?: Change[] } | { error: string };
export const rk = (p: Pair) => `${p.before?.pathname}|${p.after?.pathname}`;

function load(src: string) {
  return new Promise<HTMLImageElement>((ok, ko) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = ko;
    i.src = src;
  });
}

/**
 * Compares two screenshots and returns ZONES that change (rectangles), not a sea of red
 * pixels. Same engine as the server (pixeldiff.ts), which has usually done it already.
 */
async function compare(before: Asset, after: Asset): Promise<Result> {
  const [a, b] = await Promise.all([load(fileUrl(before.pathname)), load(fileUrl(after.pathname))]);
  const r = diff(a, b);
  return "error" in r ? r : { ...r, boxes: r.boxes.filter((z) => !inStatusBar(z, b.naturalWidth, b.naturalHeight)) };
}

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
    if (r) return { pct: r.pct, boxes: r.boxes, note: movedNote(r.moved, a.naturalHeight, b.naturalHeight) };
  }
  // Different widths or too different to align: compare scaled down.
  const W = PLAIN_W;
  const Hb = Math.max(1, Math.round(b.naturalHeight * (W / b.naturalWidth)));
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
  const r = plainDiff(draw(a), draw(b), W, H, Hb);
  return { ...r, note: sizeNote(a.naturalWidth, a.naturalHeight, b.naturalWidth, b.naturalHeight) };
}

/**
 * Results for every pair: what the server already computed (`known`), and the rest
 * compared here, two at a time so the page does not freeze. Keyed by the pair of files.
 */
export function useComparisons(ps: Pair[], known?: Record<string, Result>) {
  const [results, setResults] = useState<Record<string, Result>>({});
  const done = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    const queue = ps.filter((p) => p.before && p.after && !done.current.has(rk(p)) && !known?.[rk(p)]);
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
  }, [ps, known]);
  return useMemo(() => ({ ...known, ...results }), [known, results]);
}

/** What the server computed for a version, keyed like the client's pairs. */
export function serverResults(r: Revision): Record<string, Result> {
  const out: Record<string, Result> = {};
  for (const s of r.diff?.screens ?? []) if (s.before && s.after && s.status !== "error") out[`${s.before}|${s.after}`] = { pct: s.pct, boxes: s.zones, note: s.note, what: s.what };
  return out;
}

export type Status = "changed" | "same" | "new" | "gone" | "pending" | "error" | "noshot";
export function statusOf(p: Pair, results: Record<string, Result>): Status {
  if (p.noShot) return "noshot";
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
