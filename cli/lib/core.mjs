// CLI core: Vistazo HTTP client, attachment upload, screenshot runner.
// The runner runs in YOUR environment (not on the hosted backend): Playwright needs a
// real browser and Vercel serverless functions are not the place for that.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, readdir, rm, stat, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { put } from "@vercel/blob/client";
import { captureDevice } from "./devices.mjs";
import { globRe } from "./globs.mjs";

export function env() {
  const url = (process.env.VISTAZO_URL || "").replace(/\/$/, "");
  const key = process.env.VISTAZO_API_KEY || "";
  const project = process.env.VISTAZO_PROJECT || "";
  return { url, key, project };
}

export function client({ url, key }) {
  if (!url) throw new Error("Missing VISTAZO_URL");
  if (!key) throw new Error("Missing VISTAZO_API_KEY (the app's agent key; never store it in the repo)");
  const call = async (method, p, body, type) => {
    const raw = type !== undefined;
    // After long synchronous work (git, following imports) the server has closed the idle
    // connection and Node has not noticed yet: let it, or the request goes to a dead socket.
    await new Promise((ok) => setTimeout(ok, 20));
    const res = await fetch(url + p, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { "Content-Type": raw ? type : "application/json" } : {}) },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${p} → ${res.status}: ${data.error || ""}${data.issues ? " " + JSON.stringify(data.issues) : ""}`);
    return data;
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), patch: (p, b) => call("PATCH", p, b), put: (p, bytes, type) => call("PUT", p, bytes, type) };
}

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", webm: "video/webm", mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf", zip: "application/zip", html: "text/html", json: "application/json", txt: "text/plain" };
export const typeOf = (f) => TYPES[path.extname(f).slice(1).toLowerCase()] || "application/octet-stream";
const kindOf = (t) => (t.startsWith("image/") ? "image" : t.startsWith("video/") ? "video" : "artifact");

/** Pixel size of a PNG, JPEG or WebP (to tell phone screenshots from desktop ones). */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    // JPEG: walk the segments up to a start-of-frame (SOF0..SOF15, not DHT/JPG/DAC).
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return {};
      const m = buf[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return {};
  }
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const t = buf.toString("ascii", 12, 16);
    if (t === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (t === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (t === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
  }
  return {};
}

export async function upload(api, project, file, origin = "playwright", caption) {
  const buf = await readFile(file);
  const contentType = typeOf(file);
  const { pathname, clientToken, uploadUrl } = await api.post(`/api/projects/${project}/uploads`, {
    filename: path.basename(file),
    contentType,
    size: buf.length,
  });
  // Server with files on disk (self-hosted or local demo): the bytes go to that same server.
  if (uploadUrl) await api.put(uploadUrl, buf, contentType);
  else await put(pathname, buf, { access: "private", token: clientToken, contentType, multipart: buf.length > 8e6 });
  return { pathname, kind: kindOf(contentType), name: path.basename(file), contentType, size: buf.length, origin, caption, ...imageSize(buf) };
}

// ---------- Configuration ----------
/**
 * Repo configuration: --config, or vistazo.json / vistazo.config.json in the current
 * folder or at the git root. No secrets: the key goes in VISTAZO_API_KEY.
 */
export async function loadConfig(file) {
  // VISTAZO_CONFIG: a config that lives outside the repo (a try-out, or a repo that is not yours to change).
  file ||= process.env.VISTAZO_CONFIG;
  const tries = file ? [file] : ["vistazo.json", "vistazo.config.json"].flatMap((f) => [f, path.join(gitRoot() || ".", f)]);
  for (const f of tries) {
    try {
      const cfg = JSON.parse(await readFile(f, "utf8"));
      cfg.flows ||= [];
      cfg._dir = path.dirname(path.resolve(f));
      return cfg;
    } catch (e) {
      if (file) throw new Error(`Cannot read ${file}: ${e.message}`);
    }
  }
  return { flows: [], _dir: process.cwd() };
}

export function gitRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** Data of a QR label page: the <script id="page-data"> block in its HTML. */
export function kitFromHtml(html) {
  const m = /<script[^>]*id=["']page-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) throw new Error("Cannot find the page-data block in the kit HTML");
  return JSON.parse(m[1]);
}

/**
 * Test kit: a JSON file (QR label page format), the HTML page itself, or an https link
 * to an already published page.
 */
export async function loadKit(ref, base = process.cwd()) {
  if (!ref) return undefined;
  if (/^https:\/\//.test(ref)) return { pages: [], url: ref };
  const file = path.resolve(base, ref);
  const text = await readFile(file, "utf8");
  return /\.html?$/i.test(file) || text.trimStart().startsWith("<") ? kitFromHtml(text) : JSON.parse(text);
}

const sub = (v) => (typeof v === "string" ? v.replace(/\$\{env:([A-Z0-9_]+)\}/g, (_, n) => process.env[n] ?? "") : v);

function hostAllowed(baseUrl, allow) {
  if (!allow?.length) return true;
  const h = new URL(baseUrl).hostname;
  return allow.some((p) => (p.startsWith("*.") ? h.endsWith(p.slice(1)) : h === p));
}

/** Native app (Android/iOS) or web, from the config. */
export const isDevice = (cfg) => !!cfg.device || cfg.platform === "android" || cfg.platform === "ios";

/**
 * Takes the screenshots of one version of the app: the web at `target.baseUrl`, or the
 * phone app (installing `target.app` and/or opening `target.open` first). Leaves
 * `<flow>__<step>.png` and a manifest.json in outDir.
 */
export async function capture(cfg, { baseUrl, outDir, target = {}, log = console.error }) {
  await mkdir(outDir, { recursive: true });
  const t = { ...target, baseUrl: target.baseUrl || baseUrl };
  const flows = isDevice(cfg) ? await captureDevice(cfg, { outDir, target: t, log }) : await captureWeb(cfg, { baseUrl: t.baseUrl, outDir, log });
  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify({ target: { ...t, label: t.label }, flows }, null, 2));
  return flows;
}

/**
 * Two versions of the same app, same flows: `base` (production, the main branch's
 * preview, the previous APK…) and `head` (this branch). Vistazo then compares them on
 * the server, screen by screen.
 */
export async function captureVersions(cfg, { base, head, outDir, log = console.error }) {
  // The base only needs screenshots to compare with: no video.
  const baseFlows = await capture({ ...cfg, video: false }, { outDir: path.join(outDir, "base"), target: { label: "base", ...base }, log });
  const flows = await capture(cfg, { outDir: path.join(outDir, "head"), target: { label: "this version", ...head }, log });
  return { flows, baseFlows };
}

// ---------- Only the screens a change can affect ----------

/** Files this branch changed against `base` (merge base, like a PR), read only. */
export function changedFiles(base = "origin/main", cwd = process.cwd()) {
  const git = (...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const mb = git("merge-base", base, "HEAD");
  const committed = git("diff", "--name-only", mb, "HEAD");
  const local = git("diff", "--name-only", "HEAD");
  return [...new Set([...committed.split("\n"), ...local.split("\n")].filter(Boolean))];
}

/**
 * Flows to capture for a change. A flow with `paths` (globs) runs when a changed file
 * matches; one without `paths` always runs. `shared` globs (design tokens, layout,
 * global CSS…) bring every flow in.
 */
export function flowsFor(cfg, files) {
  const hit = (globs) => (globs || []).some((g) => files.some((f) => globRe(g).test(f)));
  if (hit(cfg.shared)) return { flows: cfg.flows, why: "a shared file changed: every screen" };
  const flows = cfg.flows.filter((f) => !f.paths?.length || hit(f.paths));
  return { flows, why: `${flows.length} of ${cfg.flows.length} flows touch the changed files` };
}

/**
 * Walks the flows with Playwright and saves screenshots (and a video per flow).
 * The agent writes the actions from the plain-language description.
 */
export async function captureWeb(cfg, { baseUrl, outDir, log = console.error }) {
  if (!baseUrl) throw new Error("Missing baseUrl (in the config or --live-url)");
  if (!hostAllowed(baseUrl, cfg.allowHosts))
    throw new Error(`Host not allowed for screenshots: ${new URL(baseUrl).hostname}. Check allowHosts (protects against capturing real environments).`);
  let chromium;
  try {
    // First the Playwright of the project under review; otherwise the CLI's own.
    let mod;
    try {
      const req = createRequire(path.join(process.cwd(), "package.json"));
      mod = await import(pathToFileURL(req.resolve("playwright")).href);
    } catch {
      mod = await import("playwright");
    }
    chromium = mod.chromium ?? mod.default.chromium;
  } catch {
    throw new Error("Playwright is not installed here: npm i -D playwright && npx playwright install chromium");
  }
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  const viewport = cfg.viewport || { width: 1280, height: 800 };
  const result = [];
  try {
    for (const flow of cfg.flows) {
      const ctx = await browser.newContext({
        viewport,
        deviceScaleFactor: cfg.deviceScaleFactor || 1,
        isMobile: !!cfg.isMobile,
        hasTouch: !!cfg.isMobile,
        locale: cfg.locale || "en-US",
        ...(cfg.video !== false ? { recordVideo: { dir: path.join(outDir, "video"), size: viewport } } : {}),
      });
      const page = await ctx.newPage();
      // Stable screenshots: same clock on every run, no motion.
      if (cfg.freezeTime !== false) await page.clock.setFixedTime(new Date(cfg.freezeTime || "2026-01-15T10:00:00Z")).catch(() => {});
      await page.emulateMedia({ reducedMotion: "reduce" }).catch(() => {});
      const steps = [];
      for (const step of flow.steps || []) {
        for (const a of step.actions || []) {
          const [op] = Object.keys(a);
          const v = a[op];
          if (op === "goto") await page.goto(new URL(sub(v), baseUrl).toString(), { waitUntil: "networkidle" });
          else if (op === "click") await page.locator(sub(v)).first().click();
          else if (op === "fill") await page.locator(sub(v[0])).first().fill(sub(v[1]));
          else if (op === "select") await page.locator(sub(v[0])).first().selectOption(sub(v[1]));
          else if (op === "press") await page.keyboard.press(v);
          else if (op === "waitFor") await page.locator(sub(v)).first().waitFor();
          else if (op === "wait") await page.waitForTimeout(Number(v));
          else if (op === "expectText") await page.getByText(sub(v)).first().waitFor({ timeout: 5000 });
          else throw new Error(`Unknown action in ${flow.key}/${step.key}: ${op}`);
        }
        const s = { key: step.key, title: step.title, notes: step.notes, source: step.source, url: page.url(), files: [] };
        if (step.capture !== false) {
          await page.evaluate(() => document.fonts?.ready).catch(() => {});
          await page.waitForTimeout(cfg.settleMs ?? 250);
          const f = path.join(outDir, `${flow.key}__${step.key}.png`);
          await page.screenshot({
            path: f,
            fullPage: !!step.fullPage,
            animations: "disabled",
            mask: (cfg.mask || []).map((m) => page.locator(m)),
          });
          s.files.push(f);
          const texts = await pageTexts(page, !!step.fullPage).catch(() => []);
          if (texts.length) s.texts = texts;
          log(`  📸 ${flow.key}/${step.key}`);
        }
        steps.push(s);
      }
      const video = page.video();
      await ctx.close();
      if (video) {
        const vp = await video.path();
        steps.push({ key: "video", title: "Flow video", notes: "Recorded by Playwright (no audio).", files: [vp] });
      }
      result.push({ key: flow.key, title: flow.title, description: flow.description, steps });
    }
  } finally {
    await browser.close();
  }
  return result;
}

/**
 * Folder of screenshots taken elsewhere (by hand, Appium, Maestro, simulator…).
 * Naming: <flow>__<step>[__n].<ext>, or a manifest.json like the one `capture` writes.
 */
export async function fromDir(dir, cfg) {
  const names = (await readdir(dir)).sort();
  if (names.includes("manifest.json")) {
    const m = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
    return m.flows.map((f) => ({ ...f, steps: f.steps.map((s) => ({ ...s, files: s.files.map((x) => (path.isAbsolute(x) ? x : path.join(dir, x))) })) }));
  }
  if (cfg.maestro) {
    const { fromMaestro } = await import("./maestro.mjs");
    const run = await fromMaestro(dir, path.resolve(gitRoot() || cfg._dir || ".", cfg.maestro)).catch((e) => {
      // An older branch may not have the tests yet: the file names are enough.
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (run) return run;
  }
  const flows = new Map();
  for (const n of names) {
    const full = path.join(dir, n);
    if (!(await stat(full)).isFile()) continue;
    const base = n.replace(/\.[^.]+$/, "");
    const [fk, sk = base] = base.includes("__") ? base.split("__") : ["screenshots", base];
    const cf = cfg.flows.find((f) => f.key === fk);
    if (!flows.has(fk)) flows.set(fk, { key: fk, title: cf?.title || fk, description: cf?.description, steps: [] });
    const f = flows.get(fk);
    let s = f.steps.find((x) => x.key === sk);
    if (!s) {
      const cs = cf?.steps?.find((x) => x.key === sk);
      s = { key: sk, title: cs?.title || sk, notes: cs?.notes, files: [] };
      f.steps.push(s);
    }
    s.files.push(full);
  }
  // In the order the config walks them, when it knows them: "before" and "now" read as a story.
  for (const f of flows.values()) {
    const at = (k) => (cfg.flows.find((x) => x.key === f.key)?.steps ?? []).findIndex((x) => x.key === k) >>> 0;
    f.steps.sort((a, b) => at(a.key) - at(b.key));
  }
  return [...flows.values()];
}

/** Pull request event of GitHub Actions, if we run there (read from the event file). */
function ghEvent() {
  try {
    const p = process.env.GITHUB_EVENT_PATH;
    return p ? JSON.parse(readFileSync(p, "utf8")).pull_request ?? null : null;
  } catch {
    return null;
  }
}

/**
 * Commit this version shows. In a GitHub Actions pull_request run, the PR head (not the
 * temporary merge commit); otherwise HEAD. VISTAZO_COMMIT overrides. Read only.
 */
export function gitCommit(cwd = process.cwd()) {
  if (process.env.VISTAZO_COMMIT) return process.env.VISTAZO_COMMIT;
  const head = ghEvent()?.head?.sha;
  if (head) return head;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Current git branch (or undefined outside a repo). In CI, the PR's branch. Read only. */
export function gitBranch(cwd = process.cwd()) {
  if (process.env.GITHUB_HEAD_REF) return process.env.GITHUB_HEAD_REF;
  try {
    const b = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return b && b !== "HEAD" ? b : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Link to the open PR of the current branch, if `gh` is installed and signed in.
 * Read ONLY (gh pr view): never creates or touches PRs. Without gh or a PR, returns undefined.
 */
export function prForBranch(cwd = process.cwd()) {
  const ev = ghEvent();
  if (ev?.html_url) return ev.html_url;
  try {
    const u = execFileSync("gh", ["pr", "view", "--json", "url", "-q", ".url"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000 }).trim();
    return /^https:\/\//.test(u) ? u : undefined;
  } catch {
    return undefined;
  }
}

/** Open review for a branch (or null). */
export async function reviewForBranch(api, project, branch) {
  if (!branch) return null;
  const { reviews } = await api.get(`/api/projects/${project}/reviews`);
  return reviews.find((r) => r.branch === branch && r.status === "open") ?? null;
}

/**
 * Uploads the files and publishes a version. Same API as the form.
 * `review`: { id } for a specific review, or { branch, title, purpose, testData, testKit, prUrl }:
 * the version goes to the open review for that branch, or creates a new one.
 */
/** Visible text of a page and where (fractions of the screenshot), the web side of what `texts()` reads on a phone. */
function pageTexts(page, full) {
  return page.evaluate((full) => {
    const W = full ? document.documentElement.scrollWidth : innerWidth;
    const H = full ? document.documentElement.scrollHeight : innerHeight;
    const ox = full ? scrollX : 0, oy = full ? scrollY : 0;
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && out.length < 400; n = walk.nextNode()) {
      const t = n.textContent.replace(/\s+/g, " ").trim();
      if (!t || !n.parentElement || getComputedStyle(n.parentElement).visibility === "hidden") continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const x = (r.left + ox) / W, y = (r.top + oy) / H;
      if (x >= 1 || y >= 1 || x + r.width / W <= 0 || y + r.height / H <= 0) continue;
      out.push({ t: t.slice(0, 300), x: Math.max(0, x), y: Math.max(0, y), w: Math.min(1, r.width / W), h: Math.min(1, r.height / H) });
    }
    return out;
  }, full);
}

/** What a capture knows about its screenshot besides the pixels: areas to skip, text on screen. */
const extras = (s) => ({ ...(s.ignore?.length ? { ignore: s.ignore } : {}), ...(s.texts?.length ? { texts: s.texts } : {}) });

export async function publish(api, project, { title, summary, liveUrl, previews, meta, flows, base, design, origin, review = {}, app, log = console.error }) {
  const up = async (list) => {
    const out = [];
    for (const f of list) {
      const steps = [];
      for (const s of f.steps) {
        const assets = [...(s.assets || [])];
        for (const file of s.files || []) {
          const a = await upload(api, project, file, origin);
          assets.push(a.kind === "image" ? { ...a, ...extras(s) } : a);
          log(`  ⬆ ${path.basename(file)}`);
        }
        steps.push({ key: s.key, title: s.title, notes: s.notes, url: s.url, assets });
      }
      out.push({ key: f.key, title: f.title, description: f.description, steps });
    }
    return out;
  };
  // base: screenshots of the base branch ("before this PR"), same flow/step keys as `flows`.
  const baseOut = base?.flows?.length ? { label: base.label || "base", flows: await up(base.flows) } : undefined;
  // design: what it should look like (Figma exports…), same keys; shown next to "now".
  const designOut = design?.flows?.length ? { label: design.label || "Design", flows: await up(design.flows) } : undefined;
  return api.post(`/api/projects/${project}/revisions`, { title, summary, liveUrl, previews, meta, flows: await up(flows), ...(baseOut ? { base: baseOut } : {}), ...(designOut ? { design: designOut } : {}), source: "agent", review, ...(app ? { app } : {}) });
}

/**
 * Version to read feedback from: the latest one of the current branch's review;
 * otherwise, the one of the app's most recent open review.
 */
export async function latestRevision(api, project, branch = gitBranch(), concept) {
  const { reviews } = await api.get(`/api/projects/${project}/reviews`);
  if (concept) {
    const c = reviews.filter((x) => x.title.trim().toLowerCase() === concept.trim().toLowerCase()).sort((x, y) => (x.status === y.status ? y.updatedAt - x.updatedAt : x.status === "open" ? -1 : 1))[0];
    if (!c) throw new Error(`No concept called "${concept}"`);
    return c.latestRevisionId;
  }
  const r = reviews.find((x) => x.branch === branch && x.status === "open") ?? reviews.find((x) => x.status === "open") ?? reviews[0];
  if (!r) throw new Error("The app has no reviews");
  return r.latestRevisionId;
}

/** Screenshots of a branch as it is now (CI on develop/main): they become its baseline. */
export async function publishBaseline(api, project, { branch, flows, origin = "playwright", makeDefault = false, log = console.error }) {
  const out = [];
  for (const f of flows) {
    const steps = [];
    for (const s of f.steps) {
      const assets = [];
      for (const file of s.files || []) if (typeOf(file).startsWith("image/")) assets.push({ ...(await upload(api, project, file, origin)), ...extras(s) });
      if (assets.length) steps.push({ key: s.key, title: s.title, assets });
      log(`  ⬆ ${f.key}/${s.key}`);
    }
    if (steps.length) out.push({ key: f.key, title: f.title, steps });
  }
  return api.post(`/api/projects/${project}/baselines`, { branch, flows: out, ...(makeDefault ? { default: true } : {}) });
}

/** Downloads the images Vistazo generated with the changes marked (one per changed screen). */
export async function downloadDiff(api, revisionId, outDir, { url, key }) {
  const { diff, files } = await api.get(`/api/revisions/${revisionId}/diff?compute`);
  if (!diff) return { diff: null, saved: [] };
  await mkdir(outDir, { recursive: true });
  const saved = [];
  for (const [k, href] of Object.entries(files)) {
    const res = await fetch(href.startsWith("http") ? href : url + href, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) continue;
    const f = path.join(outDir, `${k.replace(/\//g, "__")}.png`);
    await writeFile(f, Buffer.from(await res.arrayBuffer()));
    saved.push(f);
  }
  return { diff, saved };
}

// ---------- Test kit from what the repo already has ----------

const SECRET = /pass(word)?|pwd|secret|token|api[-_]?key|private|credential|auth/i;
const KIND_BY_NAME = [
  [/slot|location|ubicaci|bin|shelf|rack|zone/i, "location"],
  [/user|email|login|account/i, "user"],
  [/product|sku|ean|barcode|item|article/i, "product"],
  [/card/i, "card"],
  [/url|link/i, "link"],
  [/code|qr|tag|label|pallet|palet|bag|bolsa|handbag/i, "code"],
];
const kindFor = (name) => KIND_BY_NAME.find(([re]) => re.test(name))?.[1] ?? "other";
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "android", "ios", "Pods", "coverage", ".expo", "vendor"]);
const DATA_FILE = /(fixture|seed|test[-_]?data|mock|sample|slots|users|products|e2e|kit)[^/]*\.json$/i;
const DATA_DIR = /(^|\/)(e2e|tests?|fixtures?|seeds?|mocks?|__fixtures__|testdata|cypress|maestro|playwright)(\/|$)/i;

/**
 * Builds a test kit from data the repo already has for its tests: JSON fixtures, seeds,
 * E2E data (slots, users, products…). Each list of values becomes a page of labels to
 * scan or copy. Anything that looks like a password or token is left out, always: the
 * kit is shown to reviewers. The result is for YOU to check before publishing it.
 */
export async function scanKit(root = gitRoot() || process.cwd(), { max = 60 } = {}) {
  const files = [];
  const walk = async (dir, depth = 0) => {
    if (depth > 7 || files.length > 200) return;
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".maestro") continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(full, depth + 1);
      } else if (e.isFile() && DATA_FILE.test(e.name) && DATA_DIR.test(path.relative(root, full))) files.push(full);
    }
  };
  await walk(root);
  const pages = [];
  const skipped = [];
  for (const f of files) {
    let data;
    try {
      if ((await stat(f)).size > 2e6) continue;
      data = JSON.parse(await readFile(f, "utf8"));
    } catch {
      continue;
    }
    const rows = [];
    const visit = (v, name, depth) => {
      if (depth > 3 || rows.length >= 20) return;
      if (SECRET.test(name)) return void skipped.push(`${path.relative(root, f)}: ${name}`);
      if (Array.isArray(v)) {
        const scalars = v.filter((x) => typeof x === "string" || typeof x === "number").map(String).filter((x) => x.length && x.length <= 120);
        if (scalars.length >= 2) {
          const kind = kindFor(name);
          rows.push({ title: name, icon: kind, labels: scalars.slice(0, max).map((code) => ({ kind, code })) });
          return;
        }
        // Array of objects: a label per object, from its most code-like field.
        const objs = v.filter((x) => x && typeof x === "object" && !Array.isArray(x));
        if (objs.length >= 2) {
          const keys = Object.keys(objs[0]).filter((k) => !SECRET.test(k));
          const codeKey = keys.find((k) => /code|ean|sku|barcode|email|user|id$|name/i.test(k) && typeof objs[0][k] !== "object");
          const nameKey = keys.find((k) => /name|title|label|description/i.test(k) && k !== codeKey);
          if (codeKey) {
            const kind = kindFor(`${name} ${codeKey}`);
            rows.push({ title: name, icon: kind, labels: objs.slice(0, max).filter((o) => o[codeKey] != null).map((o) => ({ kind, code: String(o[codeKey]).slice(0, 400), ...(nameKey && o[nameKey] ? { name: String(o[nameKey]).slice(0, 120) } : {}) })) });
          }
          return;
        }
      }
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visit(x, k, depth + 1);
    };
    visit(data, path.basename(f, ".json"), 0);
    if (rows.length) pages.push({ title: path.basename(f, ".json"), rows, meta: [{ label: "From", value: path.relative(root, f) }] });
  }
  return { kit: { title: "Test data from the repo", pages }, files: files.map((f) => path.relative(root, f)), skipped };
}

// ---------- Versions to capture, from flags or MCP arguments ----------

/**
 * `head` is this version, `base` the one to compare with (optional). Web: a URL each.
 * Phone: an APK/.app to install and/or a link to open (Expo dev client, EAS Update…).
 */
export function targetsFrom(a, cfg) {
  const head = { baseUrl: a.liveUrl || cfg.baseUrl, app: a.app, open: a.link };
  const hasBase = a.baseUrl || a.baseApp || a.baseLink;
  const base = hasBase ? { baseUrl: a.baseUrl || head.baseUrl, app: a.baseApp, open: a.baseLink, label: a.baseLabel } : null;
  return { head, base };
}

/** Flows to capture: all, or only those the branch's changes touch (`onlyChanged`). */
export function pickFlows(cfg, { onlyChanged, against, log = console.error }) {
  if (!onlyChanged) return cfg;
  const ref = against || (cfg.baseBranch ? `origin/${cfg.baseBranch}` : "origin/main");
  let files;
  try {
    files = changedFiles(ref);
  } catch {
    log(`  (cannot diff against ${ref}: capturing every flow)`);
    return cfg;
  }
  const { flows, why } = flowsFor(cfg, files);
  log(`  ${files.length} changed file(s) vs ${ref}: ${why}`);
  return { ...cfg, flows };
}

/** Captures this version (and the base, if given) for publishing. */
export async function captureForPublish(cfg, a, { outDir, log = console.error }) {
  const c = pickFlows(cfg, { onlyChanged: a.onlyChanged, against: a.against, log });
  if (!c.flows.length) throw new Error("No flow to capture (none touches the changed files)");
  const { head, base } = targetsFrom(a, c);
  if (!base) return { flows: await capture(c, { outDir, target: head, log }), base: undefined };
  const v = await captureVersions(c, { base, head, outDir, log });
  return { flows: v.flows, base: { label: base.label || labelOf(base), flows: v.baseFlows } };
}

const labelOf = (t) => (t.app ? path.basename(t.app) : t.open ? "base link" : t.baseUrl ? new URL(t.baseUrl).host : "base");

/**
 * Downloads, for each comment on a screenshot, the image with its pin and what the
 * reviewer drew (to look at, not to obey). Returns { commentId: file }.
 */
export async function downloadCommentImages(json, outDir, { url, key }) {
  const all = [...(json.open || []), ...(json.resolved || [])].filter((c) => c.image);
  if (!all.length) return {};
  await mkdir(outDir, { recursive: true });
  const out = {};
  for (const c of all) {
    const res = await fetch(c.image.startsWith("http") ? c.image : url + c.image, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) continue;
    const f = path.join(outDir, `comment-${String(c.id).replace(/[^a-zA-Z0-9_-]/g, "")}.png`);
    await writeFile(f, Buffer.from(await res.arrayBuffer()));
    out[c.id] = f;
  }
  return out;
}

// ---------- From a pull request ----------

/** App settings that travel with a version (from vistazo.json). */
export const lookOf = (cfg, platform = cfg.platform) => {
  const p = platform === "android" || platform === "ios" ? "mobile" : platform;
  const look = { ...(p ? { platform: p } : {}), ...(cfg.kinds ? { kinds: cfg.kinds } : {}), ...(cfg.baseBranch ? { baseBranch: cfg.baseBranch } : {}), ...(cfg.repo ? { repo: cfg.repo } : {}) };
  return Object.keys(look).length ? look : undefined;
};

/**
 * Publishes a PR: its description, its screenshots (those taken with `vistazo shot` on its
 * branch, a folder, or the ones in the description), its code and the screens it touches.
 * New screenshots make a new version; without them, the review just follows the PR.
 */
export async function publishPr(api, project, cfg, ref, { shots, baseShots, baseLabel, summary, force, onlyScreens, cwd = process.cwd(), log = console.error } = {}) {
  const P = await import("./pr.mjs");
  const { flowsFromShots, shotsDir } = await import("./shots.mjs");
  const { visible } = await import("./impact.mjs");
  const pr = P.readPr(ref, { cwd, repo: cfg.repo });
  const { reviews } = await api.get(`/api/projects/${project}/reviews`);
  const prior = reviews.find((r) => r.prUrl === pr.url) ?? reviews.find((r) => r.branch === pr.headRefName && r.status === "open");
  const info = P.prInfo(pr);

  let flows = [], base = [], design = [], from = "description", parts = P.shotsInBody(pr.body).map((x) => [x.before, x.after, x.design].join());
  const hashes = () => flows.concat(base).flatMap((f) => f.steps.flatMap((s) => s.files)).map((f) => createHash("sha256").update(readFileSync(f)).digest("hex"));
  if (shots) {
    flows = await fromDir(shots, cfg);
    base = baseShots ? await fromDir(baseShots, cfg) : [];
    from = "folder";
  } else {
    const mine = await flowsFromShots(shotsDir(cfg, pr.headRefName));
    if (mine.flows.length || mine.base.length) ({ flows, base } = mine), (from = "shots");
  }
  if (from !== "description") parts = hashes();
  const digest = P.digestOf(parts);
  // New screenshots make a version. Without them, the review only follows the PR and its code.
  const fresh = force || (parts.length > 0 && prior?.digest !== digest);
  const tmp = path.join(os.tmpdir(), `vistazo-pr-${pr.number}-${Date.now()}`);
  if (from === "description" && fresh) ({ flows, base, design } = await P.flowsFromBody(pr, { outDir: tmp, cwd, log }));
  const has = flows.length > 0 || base.length > 0;
  if (!force && prior && prior.pr?.sha === pr.headRefOid && !(fresh && has)) {
    await api.patch(`/api/reviews/${prior.id}`, { pr: info });
    return { same: true, pr, url: `/r/${prior.latestRevisionId}` };
  }
  // In bulk, a PR with nothing to see (backend, CI…) is not a visual review.
  if (onlyScreens && !prior && !has && !visible(pr.files.map((f) => f.path))) return { skipped: true, pr };
  P.haveCommit(pr, cwd);
  // The screens to match with the code: the ones being published, or the ones already there.
  const shown = has || !prior ? flows : (await api.get(`/api/revisions/${prior.latestRevisionId}`)).revision.flows.map((f) => ({ ...f, steps: f.steps.filter((s) => s.assets.length) }));
  const code = P.codeOf({ files: pr.files, cfg, flows: shown, cwd, ref: pr.headRefOid, log });
  const text = summary ?? P.summaryOf(pr.body);
  if (prior && !has) {
    await api.patch(`/api/reviews/${prior.id}`, { pr: info, code, target: pr.baseRefName, prUrl: pr.url });
    return { updated: true, pr, url: `/r/${prior.latestRevisionId}`, missing: code.missing };
  }
  if (onlyScreens && !prior && !has && !code.missing.length && !code.shared.length) return { skipped: true, pr };
  const review = { ...(prior ? { id: prior.id } : {}), branch: pr.headRefName, title: pr.title.slice(0, 160), prUrl: pr.url, target: pr.baseRefName, pr: info, code, digest };
  const tests = P.testsOf(pr.body);
  const r = await publish(api, project, {
    title: pr.title.slice(0, 160),
    summary: text,
    previews: cfg.open || [],
    meta: { branch: pr.headRefName, commit: pr.headRefOid, base: pr.baseRefName },
    flows,
    base: base.length ? { label: baseLabel || pr.baseRefName.slice(0, 60), flows: base } : undefined,
    design: design.length ? { label: "Design", flows: design } : undefined,
    origin: "external",
    review: { ...review, purpose: text, ...(tests.length ? { testPlan: tests } : {}) },
    app: lookOf(cfg),
    log: () => {},
  });
  await rm(tmp, { recursive: true, force: true });
  const n = (fs) => fs.reduce((a, f) => a + f.steps.length, 0);
  return { ...r, pr, from, now: n(flows), before: n(base), missing: code.missing };
}
