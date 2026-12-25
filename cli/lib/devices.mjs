// Screenshots of native apps, on YOUR machine: an Android device or emulator through adb,
// an iOS simulator through simctl. The same flows/steps/actions as the web runner, with
// the actions a phone understands. Interactions that simctl cannot do (tapping on iOS)
// go through Maestro: a step can run a Maestro flow and then take the screenshot.
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sub = (v) => (typeof v === "string" ? v.replace(/\$\{env:([A-Z0-9_]+)\}/g, (_, n) => process.env[n] ?? "") : v);

// ---------- Android (adb) ----------

function android(dev = {}) {
  const bin = dev.adb || "adb";
  const pre = dev.serial ? ["-s", dev.serial] : [];
  const sh = async (...args) => (await run(bin, [...pre, "shell", ...args], { maxBuffer: 32e6 })).stdout.trim();
  const raw = (args) =>
    new Promise((resolve, reject) =>
      execFile(bin, [...pre, ...args], { encoding: "buffer", maxBuffer: 64e6 }, (e, out) => (e ? reject(e) : resolve(out))),
    );
  let size = null;
  const screen = async () => {
    if (size) return size;
    const m = /(\d+)x(\d+)\s*$/.exec(await sh("wm", "size"));
    return (size = m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1080, h: 2400 });
  };
  const SCALES = ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"];
  let saved = null;

  /** Visible nodes of the current screen (uiautomator): text, id, description and bounds. */
  async function nodes() {
    let xml = "";
    for (let i = 0; i < 3 && !xml.includes("<node"); i++) {
      xml = (await raw(["exec-out", "uiautomator", "dump", "/dev/tty"]).catch(() => Buffer.from(""))).toString("utf8");
      // Some phones (MIUI) cannot dump to the terminal, only to a file.
      if (!xml.includes("<node") && (await sh("uiautomator", "dump", "/sdcard/vistazo-ui.xml").catch(() => "")))
        xml = (await raw(["exec-out", "cat", "/sdcard/vistazo-ui.xml"]).catch(() => Buffer.from(""))).toString("utf8");
      if (!xml.includes("<node")) await sleep(400);
    }
    const out = [];
    for (const m of xml.matchAll(/<node\b([^>]*)>/g)) {
      const at = (k) => (new RegExp(`\\b${k}="([^"]*)"`).exec(m[1]) || [])[1] ?? "";
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at("bounds"));
      if (!b) continue;
      const [x1, y1, x2, y2] = b.slice(1).map(Number);
      if (x2 <= x1 || y2 <= y1) continue;
      const dec = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      out.push({ text: dec(at("text")), desc: dec(at("content-desc")), id: at("resource-id"), x: (x1 + x2) / 2, y: (y1 + y2) / 2, box: [x1, y1, x2, y2] });
    }
    return out;
  }
  const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
  async function find(sel, timeout = 0) {
    const want = typeof sel === "string" ? { text: sel } : sel;
    const until = Date.now() + timeout;
    for (;;) {
      const ns = await nodes();
      const hit = (n) =>
        want.id ? n.id === want.id || n.id.endsWith(`:id/${want.id}`) : [n.text, n.desc].some((t) => t && (norm(t) === norm(want.text) || (!want.exact && norm(t).includes(norm(want.text)))));
      // Exact matches first: "Sign in" should not land on "Sign in with Google".
      const exact = ns.find((n) => [n.text, n.desc].some((t) => t && want.text && norm(t) === norm(want.text)));
      const n = exact || ns.find(hit);
      if (n) return n;
      if (Date.now() >= until) return null;
      await sleep(500);
    }
  }
  const point = async ([x, y]) => {
    const s = await screen();
    return x <= 1 && y <= 1 ? [Math.round(x * s.w), Math.round(y * s.h)] : [Math.round(x), Math.round(y)];
  };
  // `input text` takes no spaces and needs shell metacharacters escaped.
  const typeable = (t) => t.replace(/([\\"'`$&|;<>()*?!#~{}[\]])/g, "\\$1").replace(/ /g, "%s");

  return {
    name: dev.serial ? `Android ${dev.serial}` : "Android",
    async prepare() {
      if (!dev.serial && !process.env.ANDROID_SERIAL) {
        const list = (await run(bin, ["devices"])).stdout.split("\n").slice(1).map((l) => l.split("\t")).filter((x) => x[1] === "device").map((x) => x[0]);
        if (list.length > 1) throw new Error(`More than one Android device (${list.join(", ")}): say which with ANDROID_SERIAL or device.serial. Never capture a personal phone by accident.`);
        if (!list.length) throw new Error("No Android device or emulator connected (adb devices)");
      }
      await run(bin, [...pre, "wait-for-device"], { timeout: 60000 });
      if (dev.clean === false) return;
      // Same picture every time: no animations, a fixed status bar (12:00, full battery, wifi).
      saved = {};
      for (const k of SCALES) {
        saved[k] = await sh("settings", "get", "global", k).catch(() => "null");
        await sh("settings", "put", "global", k, "0").catch(() => {});
      }
      const demo = (cmd, ...extra) => sh("am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", cmd, ...extra).catch(() => {});
      saved.sysui_demo_allowed = await sh("settings", "get", "global", "sysui_demo_allowed").catch(() => "null");
      await sh("settings", "put", "global", "sysui_demo_allowed", "1").catch(() => {});
      await demo("enter");
      await demo("clock", "-e", "hhmm", "1200");
      await demo("battery", "-e", "level", "100", "-e", "plugged", "false");
      await demo("network", "-e", "wifi", "show", "-e", "level", "4");
      await demo("network", "-e", "mobile", "hide");
      await demo("notifications", "-e", "visible", "false");
    },
    async restore() {
      if (!saved) return;
      await sh("am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", "exit").catch(() => {});
      for (const [k, v] of Object.entries(saved)) {
        if (v && v !== "null") await sh("settings", "put", "global", k, v).catch(() => {});
        else if (k === "sysui_demo_allowed") await sh("settings", "delete", "global", k).catch(() => {});
        else await sh("settings", "put", "global", k, "1").catch(() => {});
      }
    },
    async install(apk) {
      await run(bin, [...pre, "install", "-r", "-t", "-d", apk], { timeout: 300000 });
    },
    async open(url, pkg = dev.package) {
      // In a browser, reuse the same tab instead of opening one per step.
      const reuse = pkg && /^https?:/i.test(url) ? ["--es", "com.android.browser.application_id", pkg] : [];
      await sh("am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", `'${url.replace(/'/g, "'\\''")}'`, ...(pkg ? ["-p", pkg] : []), ...reuse);
    },
    async launch(pkg = dev.package) {
      if (!pkg) throw new Error("launch: say which package (device.package in the config)");
      await sh("monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1");
    },
    async stop(pkg = dev.package) {
      if (pkg) await sh("am", "force-stop", pkg);
    },
    /** Fresh app: its data wiped (sign-ins, carts, onboarding seen). Only with device.reset. */
    async reset(pkg = dev.package) {
      if (pkg) await sh("pm", "clear", pkg);
    },
    /** The app's own language (Android 13+), for screenshots in a given locale. */
    async locale(pkg = dev.package) {
      if (pkg && dev.locale) await sh("cmd", "locale", "set-app-locales", pkg, "--locales", dev.locale).catch(() => {});
    },
    async act(op, v, ctx) {
      if (op === "open" || op === "goto") return this.open(ctx.resolve(sub(typeof v === "string" ? v : v.url)), typeof v === "object" ? v.package : undefined);
      if (op === "launch") return this.launch(v === true ? undefined : v);
      if (op === "stop") return this.stop(v === true ? undefined : v);
      if (op === "tap") {
        const [x, y] = await point(v);
        return sh("input", "tap", String(x), String(y));
      }
      if (op === "tapText" || op === "tapId" || op === "click") {
        const sel = op === "tapId" ? { id: sub(v) } : sub(v);
        const n = await find(sel, 10000);
        if (!n) throw new Error(`Nothing on screen matches ${JSON.stringify(v)}`);
        return sh("input", "tap", String(Math.round(n.x)), String(Math.round(n.y)));
      }
      if (op === "tapIfText") {
        // Optional screens (onboarding, permission prompts): tap each text that shows up.
        for (const t of [].concat(v)) {
          const n = await find(sub(t), 1500);
          if (n) {
            await sh("input", "tap", String(Math.round(n.x)), String(Math.round(n.y)));
            await sleep(800);
          }
        }
        return;
      }
      if (op === "dismissIfText") {
        // A banner or bubble (a browser's "Translate page?", "Save password?"): swipe it away.
        for (const t of [].concat(v)) {
          const n = await find(sub(t), 1500);
          if (n) {
            await sh("input", "swipe", String(Math.round(n.x)), String(Math.round(n.y)), String(Math.round(n.x)), "0", "200");
            await sleep(600);
          }
        }
        return;
      }
      if (op === "type" || op === "fill") {
        const text = sub(Array.isArray(v) ? v[1] : v);
        if (Array.isArray(v)) await this.act("tapText", v[0], ctx);
        return sh("input", "text", typeable(text));
      }
      if (op === "key" || op === "press") return sh("input", "keyevent", /^\d+$/.test(String(v)) ? String(v) : `KEYCODE_${String(v).toUpperCase().replace(/^KEYCODE_/, "")}`);
      if (op === "back") return sh("input", "keyevent", "KEYCODE_BACK");
      if (op === "hideKeyboard") {
        const kb = await sh("dumpsys", "input_method").catch(() => "");
        if (/mInputShown=true/.test(kb)) await sh("input", "keyevent", "KEYCODE_BACK");
        return;
      }
      if (op === "swipe") {
        const dir = { up: [0.5, 0.75, 0.5, 0.3], down: [0.5, 0.3, 0.5, 0.75], left: [0.8, 0.5, 0.2, 0.5], right: [0.2, 0.5, 0.8, 0.5] }[v];
        const pts = dir ?? v;
        const [x1, y1] = await point(pts.slice(0, 2)), [x2, y2] = await point(pts.slice(2, 4));
        return sh("input", "swipe", String(x1), String(y1), String(x2), String(y2), "300");
      }
      if (op === "waitText" || op === "waitFor" || op === "expectText") {
        if (!(await find(sub(v), op === "expectText" ? 5000 : 20000))) throw new Error(`Never saw ${JSON.stringify(v)} on screen`);
        return;
      }
      if (op === "wait") return sleep(Number(v));
      if (op === "maestro") return maestro(v, dev.serial);
      throw new Error(`Unknown action for Android: ${op}`);
    },
    /**
     * Areas to leave out of the diff, as fractions of the screen. Each entry: { text } or
     * { match: "regex" } (on the text or description of what is on screen), { id },
     * { box: [x0, y0, x1, y1] } (fractions), or "keyboard" (the bottom half while it is up).
     */
    async ignored(list = []) {
      if (!list.length) return [];
      const s = await screen();
      const ns = list.some((m) => typeof m === "object" && !m.box) ? await nodes() : [];
      const out = [];
      const add = ([x1, y1, x2, y2], pad = 4) => out.push({ x: Math.max(0, (x1 - pad) / s.w), y: Math.max(0, (y1 - pad) / s.h), w: Math.min(1, (x2 - x1 + 2 * pad) / s.w), h: Math.min(1, (y2 - y1 + 2 * pad) / s.h) });
      for (const m of list) {
        if (m === "keyboard") {
          if (/mInputShown=true/.test(await sh("dumpsys", "input_method").catch(() => ""))) out.push({ x: 0, y: 0.55, w: 1, h: 0.45 });
        } else if (m.box) out.push({ x: m.box[0], y: m.box[1], w: m.box[2] - m.box[0], h: m.box[3] - m.box[1] });
        else {
          const re = m.match ? new RegExp(m.match, "i") : null;
          for (const n of ns) {
            const hit = m.id ? n.id === m.id || n.id.endsWith(`:id/${m.id}`) : [n.text, n.desc].some((t) => t && (re ? re.test(t) : norm(t).includes(norm(m.text || ""))));
            if (hit) add(n.box);
          }
        }
      }
      return out.slice(0, 40);
    },
    /** Name of the screen, from a testID marker in the tree (`screen:Cart` by default). */
    async screen(marker = "^screen:(.+)$") {
      const re = new RegExp(marker);
      // The last one is the one on top.
      return (await nodes()).map((n) => re.exec(n.id.replace(/^[\w.]+:id\//, ""))?.[1] ?? re.exec(n.desc)?.[1]).filter(Boolean).pop();
    },
    /** Text on screen and where (fractions): lets the diff say what changed in words. */
    async texts() {
      const s = await screen();
      const seen = new Set();
      const out = [];
      for (const n of await nodes()) {
        const t = (n.text || n.desc || "").replace(/\s+/g, " ").trim();
        const [x1, y1, x2, y2] = n.box;
        const f = { t: t.slice(0, 300), x: x1 / s.w, y: y1 / s.h, w: (x2 - x1) / s.w, h: (y2 - y1) / s.h };
        // Containers that only carry a description cover half the screen: they say nothing about one spot.
        if (!t || f.w * f.h > 0.2) continue;
        const k = `${t}|${x1}|${y1}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(f);
      }
      return out.slice(0, 400);
    },
    async screenshot(file) {
      // Apps with a secure surface come out black in screencap: Maestro can still see them.
      if (dev.screenshot === "maestro") return maestroShot(file, dev.serial || process.env.ANDROID_SERIAL, dev.package);
      const png = await raw(["exec-out", "screencap", "-p"]);
      if (png.length < 100 || png.readUInt32BE(0) !== 0x89504e47) throw new Error("The device did not return a screenshot (is the screen on and unlocked?)");
      // A secure surface comes out black: ask Maestro, if it is here, instead of keeping a black picture.
      if (blankPng(png)) {
        if (!hasMaestro()) throw new Error("The screenshot came out black: the app draws on a secure surface. Install Maestro and Vistazo will use it, or pass an image with --file.");
        return maestroShot(file, dev.serial || process.env.ANDROID_SERIAL, dev.package);
      }
      await writeFile(file, png);
    },
  };
}

/** Is almost every pixel black? (Reads the PNG itself, no image library.) */
export function blankPng(png) {
  try {
    const depth = png[24], type = png[25], w = png.readUInt32BE(16);
    if (depth !== 8 || png[28]) return false;
    const parts = [];
    for (let i = 8; i + 8 < png.length; i += 12 + png.readUInt32BE(i)) if (png.toString("ascii", i + 4, i + 8) === "IDAT") parts.push(png.subarray(i + 8, i + 8 + png.readUInt32BE(i)));
    const raw = inflateSync(Buffer.concat(parts));
    const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], row = w * bpp + 1;
    if (type === 3) return false;
    // Undo the row filters and look at the middle of the screen (the status bar is drawn apart).
    let prev = Buffer.alloc(row - 1), lit = 0, seen = 0;
    const rows = raw.length / row;
    for (let y = 0; y < rows; y++) {
      const f = raw[y * row], cur = Buffer.from(raw.subarray(y * row + 1, (y + 1) * row));
      for (let x = 0; f && x < cur.length; x++) {
        const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        cur[x] += f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      prev = cur;
      if (y < rows * 0.08 || y > rows * 0.93 || y % 8) continue;
      for (let x = 0; x < w; x += 8) {
        seen++;
        if (cur[x * bpp] > 12 || cur[x * bpp + Math.min(1, bpp - 1)] > 12) lit++;
      }
    }
    return seen > 0 && lit / seen < 0.002;
  } catch {
    return false;
  }
}

// ---------- iOS simulator (simctl) ----------

function ios(dev = {}) {
  const id = dev.udid || "booted";
  const simctl = (...a) => run("xcrun", ["simctl", ...a], { maxBuffer: 32e6 });
  return {
    name: `iOS simulator ${id}`,
    async prepare() {
      if (dev.clean === false) return;
      await simctl("status_bar", id, "override", "--time", "9:41", "--dataNetwork", "wifi", "--wifiMode", "active", "--wifiBars", "3", "--cellularMode", "notSupported", "--batteryState", "charged", "--batteryLevel", "100").catch(() => {});
    },
    async restore() {
      if (dev.clean !== false) await simctl("status_bar", id, "clear").catch(() => {});
    },
    async install(app) {
      await simctl("install", id, app);
    },
    async open(url) {
      await simctl("openurl", id, url);
    },
    async launch(bundle = dev.bundleId) {
      await simctl("launch", id, bundle);
    },
    async stop(bundle = dev.bundleId) {
      if (bundle) await simctl("terminate", id, bundle).catch(() => {});
    },
    async reset() {
      // simctl has no "clear data": reinstall the build (--app) for a fresh start.
    },
    async act(op, v, ctx) {
      if (op === "open" || op === "goto") return this.open(ctx.resolve(sub(typeof v === "string" ? v : v.url)));
      if (op === "launch") return this.launch(v === true ? undefined : v);
      if (op === "stop") return this.stop(v === true ? undefined : v);
      if (op === "wait") return sleep(Number(v));
      if (op === "maestro") return maestro(v, dev.udid);
      throw new Error(`"${op}" needs taps, which the iOS simulator does not take from the command line: put it in a Maestro flow ({ "maestro": "flows/x.yaml" })`);
    },
    async screenshot(file) {
      await simctl("io", id, "screenshot", "--type=png", file);
    },
  };
}

const hasMaestro = () => {
  try {
    execFileSync(maestroBin(), ["--version"], { stdio: "ignore", timeout: 30000 });
    return true;
  } catch {
    return false;
  }
};
const maestroBin = () => process.env.MAESTRO_BIN || (existsSync(path.join(os.homedir(), ".maestro/bin/maestro")) ? path.join(os.homedir(), ".maestro/bin/maestro") : "maestro");

/** Runs a Maestro flow (taps, typing, scrolling) on the device; the screenshot comes after. */
function maestro(file, device) {
  execFileSync(maestroBin(), [...(device ? ["--device", device] : []), "test", sub(file)], { stdio: ["ignore", "ignore", "inherit"], timeout: 600000 });
}

/** Screenshot through Maestro (slower than screencap, but it sees secure surfaces). */
async function maestroShot(file, device, appId = "any") {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vistazo-maestro-"));
  try {
    const flow = path.join(dir, "shot.yaml");
    await writeFile(flow, `appId: ${JSON.stringify(appId)}\n---\n- takeScreenshot: ${JSON.stringify(path.join(dir, "shot"))}\n`);
    execFileSync(maestroBin(), [...(device ? ["--device", device] : []), "test", flow], { stdio: ["ignore", "ignore", "inherit"], timeout: 120000 });
    await writeFile(file, await readFile(path.join(dir, "shot.png")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function deviceFor(cfg) {
  const dev = cfg.device || {};
  const kind = dev.kind || (cfg.platform === "ios" ? "ios" : "android");
  if (kind === "ios") return ios(dev);
  if (kind === "android") return android(dev);
  throw new Error(`Unknown device kind: ${kind} (android or ios)`);
}

/**
 * Walks the flows on a phone and leaves `<flow>__<step>.png` in outDir. `target` says
 * which version of the app: an APK/.app to install first and/or a link to open before
 * each flow (an Expo dev-client or EAS Update URL, a deep link to a preview build).
 */
export async function captureDevice(cfg, { outDir, target = {}, log = console.error }) {
  const d = deviceFor(cfg);
  const settle = cfg.settleMs ?? 800;
  const resolve = (u) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : target.baseUrl || cfg.baseUrl ? new URL(u, target.baseUrl || cfg.baseUrl).toString() : u);
  log(`📱 ${d.name}${target.label ? ` · ${target.label}` : ""}`);
  await d.prepare();
  const result = [];
  try {
    if (target.app) {
      log(`  ⤓ installing ${path.basename(target.app)}`);
      await d.install(target.app);
    }
    // Every version starts from the same state, or the second one inherits the first's.
    if (cfg.device?.reset) await d.reset();
    await d.locale?.();
    for (const flow of cfg.flows) {
      if (cfg.device?.restart !== false && (cfg.device?.package || cfg.device?.bundleId)) await d.stop();
      if (target.open) {
        await d.open(target.open);
        await sleep(cfg.openWaitMs ?? 2500);
      }
      const steps = [];
      for (const step of flow.steps || []) {
        for (const a of step.actions || []) {
          const [op] = Object.keys(a);
          try {
            await d.act(op, a[op], { resolve });
          } catch (e) {
            throw new Error(`${flow.key}/${step.key}: ${e.message}`);
          }
        }
        const s = { key: step.key, title: step.title, notes: step.notes, source: step.source, files: [] };
        if (step.capture !== false) {
          await sleep(step.settleMs ?? settle);
          const f = path.join(outDir, `${flow.key}__${step.key}.png`);
          const ignore = (await d.ignored?.([...(cfg.ignore || []), ...(flow.ignore || []), ...(step.ignore || [])])) || [];
          const texts = (await d.texts?.().catch(() => [])) || [];
          s.source ??= await d.screen?.(cfg.screenMarker).catch(() => undefined);
          await d.screenshot(f);
          s.files.push(f);
          if (ignore.length) s.ignore = ignore;
          if (texts.length) s.texts = texts;
          log(`  📸 ${flow.key}/${step.key}`);
        }
        steps.push(s);
      }
      result.push({ key: flow.key, title: flow.title, description: flow.description, steps });
    }
  } finally {
    await d.restore();
  }
  return result;
}
