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
import { changeText, explain } from "./explain";
import type { Change, Revision, RevisionDiff, ScreenDiff, Zone } from "./model";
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

/**
 * Before | after, side by side at the same height. Each zone is outlined on both, its
 * number sits in the margin (never on top of the screen), and under the pictures a
 * line per zone says what changed, when the capture carried its text.
 */
export async function markedImage(before: Buffer | null, after: Buffer, zones: Zone[], labels: [string, string], what: Change[] = []) {
  const H = 1100, GAP = 56, PAD = 32, TOP = 64;
  const fit = async (b: Buffer) => {
    const out = await sharp(b).resize({ height: H, width: 1600, fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    return { buf: out.data, w: out.info.width, h: out.info.height };
  };
  const B = before ? await fit(before) : null;
  const A = await fit(after);
  const r = 15;
  const MARGIN = 2 * r + 24; // right of "after": the numbers
  const LINE = 40;
  const lines = what.length ? what.map((c, i) => ({ n: i + 1, text: changeText(c) })) : [];
  const W = PAD * 2 + (B ? B.w + GAP : 0) + A.w + MARGIN;
  const imgH = Math.max(A.h, B?.h ?? 0);
  const total = TOP + imgH + PAD + (lines.length ? lines.length * LINE + 8 : 0);
  const ax = PAD + (B ? B.w + GAP : 0);
  // Numbers in the margin, in zone order, pushed down so they never overlap; a line joins each to its zone.
  let lastY = -Infinity;
  const tags = zones.map((z) => {
    const cy = Math.max(TOP + z.y * A.h + (z.h * A.h) / 2, lastY + 2 * r + 6);
    lastY = cy;
    return cy;
  });
  const box = (left: number, w: number, h: number, z: Zone, strong: boolean) =>
    `<rect x="${left + z.x * w}" y="${TOP + z.y * h}" width="${z.w * w}" height="${z.h * h}" rx="6" fill="${ACCENT}" fill-opacity="${strong ? 0.08 : 0.05}" stroke="${ACCENT}" stroke-width="${strong ? 4 : 3}"${strong ? "" : ' stroke-dasharray="10 6"'}/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${total}">
  <style>text{font-family:Helvetica,Arial,sans-serif;font-weight:600}</style>
  ${B ? `<text x="${PAD}" y="${TOP - 22}" font-size="22" fill="#52525b">${esc(labels[0])}</text>` : ""}
  <text x="${ax}" y="${TOP - 22}" font-size="22" fill="${ACCENT}">${esc(labels[1])}</text>
  ${zones
    .map((z, i) => {
      const cx = ax + A.w + MARGIN / 2, cy = tags[i];
      const ex = ax + (z.x + z.w) * A.w, ey = TOP + (z.y + z.h / 2) * A.h;
      return `<path d="M${ex} ${ey} L${cx - r} ${cy}" stroke="${ACCENT}" stroke-width="2" stroke-opacity="0.6" fill="none"/>
  ${B ? box(PAD, B.w, B.h, z, false) : ""}
  ${box(ax, A.w, A.h, z, true)}
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${ACCENT}"/><text x="${cx}" y="${cy + 6}" font-size="16" fill="#fff" text-anchor="middle">${i + 1}</text>`;
    })
    .join("\n  ")}
  ${lines
    .map((l, i) => {
      const y = TOP + imgH + PAD + i * LINE + 18;
      return `<circle cx="${PAD + r}" cy="${y}" r="${r}" fill="${ACCENT}"/><text x="${PAD + r}" y="${y + 6}" font-size="16" fill="#fff" text-anchor="middle">${l.n}</text>
  <text x="${PAD + 2 * r + 12}" y="${y + 8}" font-size="22" fill="#18181b">${esc(l.text)}</text>`;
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
    if (p.noShot) continue; // nothing to compare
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
      const x = explain(d.zones, p.before.texts, p.after.texts);
      const s: ScreenDiff = {
        ...base,
        status: x.zones.length ? "changed" : "same",
        zones: x.zones,
        ...(x.what.length ? { what: x.what } : {}),
        pct: Math.round(d.pct * 100) / 100,
        ...(d.note ? { note: d.note } : {}),
      };
      if (x.zones.length) {
        const img = await markedImage(a, b, x.zones, [ag.label, `v${rev.number}`], x.what);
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
