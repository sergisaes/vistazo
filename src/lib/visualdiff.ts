// Automatic visual diff, on the server, right after a version is published.
//
// For every screen: compare with the same screen on the base (the branch baseline or
// the base shots sent with the PR) or, failing that, with the previous version. The
// result (zones that changed) is stored on the version, and for each changed screen an
// image is generated, before | after, with the zones marked: the same picture the web
// shows, ready for an agent to attach to a PR or a chat.
import { get, put } from "@vercel/blob";
import { nanoid } from "nanoid";
import sharp from "sharp";
import { col } from "./db";
import type { Revision, RevisionDiff, ScreenDiff, Zone } from "./model";
import { pairs, type Shots } from "./pairs";
import { alignedDiff, inStatusBar, movedNote, plainDiff, PLAIN_W, sizeNote } from "./pixeldiff";
import { readLocal, uploadTarget, writeLocal } from "./storage";

export async function readBytes(pathname: string): Promise<Buffer | null> {
  const local = await readLocal(pathname);
  if (local) return local.body;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  const res = await get(pathname, { access: "private" });
  return res ? Buffer.from(await new Response(res.stream).arrayBuffer()) : null;
}

async function writeBytes(projectId: string, name: string, body: Buffer, contentType: string) {
  const pathname = `p/${projectId}/${nanoid(16)}/${name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80)}`;
  if (uploadTarget() === "local") await writeLocal(pathname, body, contentType);
  else await put(pathname, body, { access: "private", contentType, addRandomSuffix: false });
  return pathname;
}

type Raw = { data: Uint8ClampedArray; w: number; h: number };
async function decode(buf: Buffer, width?: number, height?: number): Promise<Raw> {
  let img = sharp(buf).flatten({ background: "#ffffff" }).ensureAlpha();
  if (width) img = img.resize({ width });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  let out: Raw = { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w: info.width, h: info.height };
  if (height && height > out.h) {
    const pad = new Uint8ClampedArray(out.w * height * 4).fill(255);
    pad.set(out.data);
    out = { data: pad, w: out.w, h: height };
  }
  return out;
}

/** Zones that changed between two screenshots (same engine as the browser). */
export async function diffImages(before: Buffer, after: Buffer, ignore: Zone[] = []): Promise<{ pct: number; zones: Zone[]; note?: string; w: number; h: number }> {
  const [ma, mb] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
  const wa = ma.width ?? 0, ha = ma.height ?? 0, wb = mb.width ?? 0, hb = mb.height ?? 0;
  if (ignore.length) [before, after] = await Promise.all([blank(before, wa, ha, ignore), blank(after, wb, hb, ignore)]);
  let res: { pct: number; boxes: Zone[]; note?: string } | null = null;
  if (wa === wb) {
    const k = wa * Math.max(ha, hb) > 8e6 ? 2 : 1;
    const w = Math.floor(wa / k);
    const [A, B] = await Promise.all([decode(before, k > 1 ? w : undefined), decode(after, k > 1 ? w : undefined)]);
    const r = alignedDiff(A.data, A.h, B.data, B.h, w);
    if (r) res = { pct: r.pct, boxes: r.boxes, note: movedNote(r.moved, ha, hb) };
  }
  if (!res) {
    const W = PLAIN_W;
    const Hb = Math.max(1, Math.round(hb * (W / wb)));
    const H = Math.max(Hb, Math.round(ha * (W / wa)));
    const [A, B] = await Promise.all([decode(before, W, H), decode(after, W, H)]);
    res = { ...plainDiff(A.data, B.data, W, H, Hb), note: sizeNote(wa, ha, wb, hb) };
  }
  const inside = (z: Zone) => ignore.some((m) => z.x >= m.x - 0.01 && z.y >= m.y - 0.01 && z.x + z.w <= m.x + m.w + 0.01 && z.y + z.h <= m.y + m.h + 0.01);
  return { pct: res.pct, zones: res.boxes.filter((z) => !inStatusBar(z, wb, hb) && !inside(z)), note: res.note, w: wb, h: hb };
}

/** Paints the ignored areas flat grey, the same in both images, so they never count as a change. */
export async function blank(buf: Buffer, w: number, h: number, boxes: Zone[]) {
  const rects = boxes.map((b) => `<rect x="${Math.round(b.x * w)}" y="${Math.round(b.y * h)}" width="${Math.round(b.w * w)}" height="${Math.round(b.h * h)}" fill="#d4d4d8"/>`).join("");
  return sharp(buf).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rects}</svg>`), top: 0, left: 0 }]).png().toBuffer();
}

const ACCENT = "#ea580c";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Before | after, side by side at the same height, the zones numbered on "after". */
export async function markedImage(before: Buffer | null, after: Buffer, zones: Zone[], labels: [string, string]) {
  const H = 1100, GAP = 40, PAD = 32, TOP = 64;
  const fit = async (b: Buffer) => {
    const out = await sharp(b).resize({ height: H, width: 1600, fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    return { buf: out.data, w: out.info.width, h: out.info.height };
  };
  const B = before ? await fit(before) : null;
  const A = await fit(after);
  const W = PAD * 2 + (B ? B.w + GAP : 0) + A.w;
  const total = TOP + Math.max(A.h, B?.h ?? 0) + PAD;
  const ax = PAD + (B ? B.w + GAP : 0);
  const r = Math.max(14, Math.round(A.w / 36));
  // The number sits outside its zone (left of it, or above when there is no room) so it never covers what changed.
  const badge = (x: number, y: number, w: number, n: number) => {
    const left = x - r - 6 >= ax + r;
    const cx = left ? x - r - 6 : Math.min(x + r, ax + A.w - r), cy = left ? y + r : Math.max(TOP + r, y - r - 6);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${ACCENT}"/><text x="${cx}" y="${cy + r * 0.38}" font-size="${Math.round(r * 1.05)}" fill="#fff" text-anchor="middle">${n}</text>`;
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${total}">
  <style>text{font-family:Helvetica,Arial,sans-serif;font-weight:600}</style>
  ${B ? `<text x="${PAD}" y="${TOP - 22}" font-size="22" fill="#52525b">${esc(labels[0])}</text>` : ""}
  <text x="${ax}" y="${TOP - 22}" font-size="22" fill="${ACCENT}">${esc(labels[1])}</text>
  ${zones
    .map((z, i) => {
      const x = ax + z.x * A.w, y = TOP + z.y * A.h, w = z.w * A.w, h = z.h * A.h;
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${ACCENT}" fill-opacity="0.10" stroke="${ACCENT}" stroke-width="4"/>
  ${badge(x, y, w, i + 1)}`;
    })
    .join("\n  ")}
</svg>`;
  return sharp({ create: { width: W, height: total, channels: 4, background: "#f4f4f5" } })
    .composite([...(B ? [{ input: B.buf, left: PAD, top: TOP }] : []), { input: A.buf, left: ax, top: TOP }, { input: Buffer.from(svg), left: 0, top: 0 }])
    .png({ compressionLevel: 8 })
    .toBuffer();
}

/** What this version is compared with: its base (branch) or else the previous version. */
async function againstOf(rev: Revision): Promise<{ from: Shots; against: RevisionDiff["against"]; label: string } | null> {
  if (rev.base?.flows.length) return { from: rev.base, against: "base", label: rev.base.label };
  if (!rev.previousRevisionId) return null;
  const p = await col.revisions().doc(rev.previousRevisionId).get();
  if (!p.exists) return null;
  const prev = p.data() as Revision;
  return { from: prev, against: "previous", label: `v${prev.number}` };
}

/** Computes and stores the diff of a version. Safe to run again (it replaces the result). */
export async function computeDiff(revisionId: string): Promise<RevisionDiff | null> {
  const snap = await col.revisions().doc(revisionId).get();
  if (!snap.exists) return null;
  const rev = snap.data() as Revision;
  const ag = await againstOf(rev);
  if (!ag) return null;
  // Against an automatic baseline, a screen missing from this version was just not captured.
  const ps = pairs(ag.from, rev, !rev.base?.auto);
  const screens: ScreenDiff[] = [];
  const cache = new Map<string, Promise<Buffer | null>>();
  const bytes = (p: string) => cache.get(p) ?? (cache.set(p, readBytes(p)), cache.get(p)!);
  for (const p of ps) {
    const base = { key: p.key, before: p.before?.pathname, after: p.after?.pathname, zones: [], pct: 0 };
    if (!p.before || !p.after) {
      screens.push({ ...base, status: p.after ? "new" : "gone" });
      continue;
    }
    try {
      const [a, b] = await Promise.all([bytes(p.before.pathname), bytes(p.after.pathname)]);
      if (!a || !b) throw new Error("missing file");
      const ignore = [...(p.before.ignore ?? []), ...(p.after.ignore ?? [])];
      const d = await diffImages(a, b, ignore);
      const s: ScreenDiff = { ...base, status: d.zones.length ? "changed" : "same", zones: d.zones, pct: Math.round(d.pct * 100) / 100, ...(d.note ? { note: d.note } : {}) };
      if (d.zones.length) {
        const img = await markedImage(a, b, d.zones, [ag.label, `v${rev.number}`]);
        s.marked = await writeBytes(rev.projectId, `diff-${p.key}.png`, img, "image/png");
      }
      screens.push(s);
    } catch {
      screens.push({ ...base, status: "error" });
    }
  }
  const count = (st: ScreenDiff["status"]) => screens.filter((s) => s.status === st).length;
  const diff: RevisionDiff = { against: ag.against, label: ag.label, at: Date.now(), screens, changed: count("changed"), added: count("new"), removed: count("gone"), same: count("same") };
  await snap.ref.update({ diff });
  return diff;
}
