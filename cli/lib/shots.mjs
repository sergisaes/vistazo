// Screenshots taken as you go: `vistazo shot "Cart"` while you work, `--before` on the old
// version, and the next publish of the branch picks them up. They wait outside the repo
// (~/.cache/vistazo), one folder per repo and branch, so nothing lands in a commit.
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deviceFor } from "./devices.mjs";
import { gitBranch } from "./core.mjs";
import { slug } from "./pr.mjs";
import { screenName } from "./impact.mjs";

export const shotsDir = (cfg, branch = gitBranch()) =>
  path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "vistazo", slug(cfg.project || cfg.repo || path.basename(cfg._dir)), slug(branch || "no-branch"));

export async function readShots(dir) {
  try {
    return JSON.parse(await readFile(path.join(dir, "shots.json"), "utf8"));
  } catch {
    return { now: [], before: [] };
  }
}

export async function addShot(cfg, { title, flow, before, note, file, source, branch, texts, capture }) {
  const dir = shotsDir(cfg, branch);
  await mkdir(dir, { recursive: true });
  const all = await readShots(dir);
  const side = before ? "before" : "now";
  const tmp = path.join(dir, `.new-${process.pid}.png`);
  if (!file) {
    const d = capture ?? (await openDevice(cfg));
    texts ??= await d.texts?.().catch(() => []);
    source ??= await d.screen?.(cfg.screenMarker).catch(() => undefined);
    await d.screenshot(tmp);
  }
  title ||= source ? screenName(source) : texts?.[0]?.t;
  if (!title) throw new Error('Say which screen it is: vistazo shot "Cart"');
  const f = flow || "Screens";
  const key = slug(title), fk = slug(f);
  // Same name on both sides = the same screen, before and now. Taking it again replaces it.
  const out = path.join(dir, `${fk}__${key}--${side}${file ? path.extname(file).toLowerCase() : ".png"}`);
  await copyFile(file || tmp, out);
  if (!file) await rm(tmp, { force: true });
  const shot = { flow: fk, flowTitle: f, key, title: title.slice(0, 160), file: out, ...(note ? { notes: note } : {}), ...(source ? { source } : {}), ...(texts?.length ? { texts } : {}) };
  const at = all[side].findIndex((x) => x.flow === fk && x.key === key);
  if (at >= 0) all[side][at] = { ...all[side][at], ...shot };
  else all[side].push(shot);
  await writeFile(path.join(dir, "shots.json"), JSON.stringify(all, null, 1));
  return { file: out, title: shot.title, pair: all[before ? "now" : "before"].some((x) => x.flow === fk && x.key === key), counts: { now: all.now.length, before: all.before.length } };
}

async function openDevice(cfg) {
  const d = deviceFor({ ...cfg, device: { ...cfg.device, clean: false } });
  await d.prepare();
  return d;
}

/** The shots waiting for this branch, as flows for publish. */
export async function flowsFromShots(dir) {
  const all = await readShots(dir);
  const group = (list) => {
    const out = [];
    for (const s of list) {
      let f = out.find((x) => x.key === s.flow);
      if (!f) out.push((f = { key: s.flow, title: s.flowTitle, steps: [] }));
      f.steps.push({ key: s.key, title: s.title, notes: s.notes, source: s.source, texts: s.texts, files: [s.file] });
    }
    return out;
  };
  return { flows: group(all.now), base: group(all.before), at: all };
}

/**
 * Takes a screenshot every time the phone settles on a screen it has not seen yet, while
 * someone (or an agent) just uses the app. Stops with Ctrl+C or after `seconds`.
 */
export async function record(cfg, { before, flow, seconds, log = console.error, device, every = 700 }) {
  const d = device ?? (await openDevice(cfg));
  const seen = new Set();
  const until = seconds ? Date.now() + seconds * 1000 : Infinity;
  let last = "", stop = false;
  const quit = () => (stop = true);
  process.once("SIGINT", quit);
  log(`Recording ${before ? "how it was" : "how it is now"}: use the app, Ctrl+C to finish.`);
  try {
    while (!stop && Date.now() < until) {
      const texts = await d.texts().catch(() => []);
      const source = await d.screen?.(cfg.screenMarker).catch(() => undefined);
      // The headings say which screen it is; numbers and codes change on their own.
      const top = texts.filter((t) => t.y < 0.35 && t.y > 0.03).map((t) => t.t.replace(/[\d#]+/g, "0")).slice(0, 4).join("|");
      const sig = texts.length ? `${source ?? ""}|${top}` : "";
      if (sig && sig === last && !seen.has(sig)) {
        seen.add(sig);
        const heading = texts.find((t) => t.y > 0.03 && t.y < 0.35 && /\p{L}{3}/u.test(t.t))?.t;
        const r = await addShot(cfg, { title: heading ?? (source && screenName(source)), flow, before, source, texts, capture: d });
        log(`  📸 ${r.title}`);
      }
      last = sig;
      await new Promise((ok) => setTimeout(ok, every));
    }
  } finally {
    process.off("SIGINT", quit);
  }
  return seen.size;
}
