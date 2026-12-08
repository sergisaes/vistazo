// `vistazo init`: looks at the repo and writes a first vistazo.json — web or phone app,
// how to open it, and one screen per route it can find. A starting point for the agent
// to refine (actions, test data), never with secrets.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const readJson = async (f) => JSON.parse(await readFile(f, "utf8").catch(() => "null"));

async function files(dir, depth = 0, out = []) {
  if (depth > 6) return out;
  let es = [];
  try {
    es = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of es) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) await files(f, depth + 1, out);
    else out.push(f);
  }
  return out;
}

const keyOf = (route) => (route === "/" ? "home" : route.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase()).slice(0, 50);
const titleOf = (route) => (route === "/" ? "Home" : route.split("/").filter(Boolean).pop().replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()));

/** Routes without dynamic segments: Next app/pages router, Expo Router. */
async function routes(root, kind) {
  const out = new Set();
  for (const base of ["app", "src/app", "pages", "src/pages"]) {
    const dir = path.join(root, base);
    for (const f of await files(dir)) {
      const rel = path.relative(dir, f).replace(/\\/g, "/");
      if (/(^|\/)(api|_[^/]*|components?)(\/|$)/.test(rel) || /\[/.test(rel)) continue;
      let r = null;
      if (kind === "next" && base.endsWith("app")) r = /(^|\/)page\.(t|j)sx?$/.test(rel) ? rel.replace(/(^|\/)page\.(t|j)sx?$/, "") : null;
      else if (/\.(t|j)sx?$/.test(rel) && !/(^|\/)_layout\./.test(rel) && !/\.(test|spec)\./.test(rel)) r = rel.replace(/\.(t|j)sx?$/, "").replace(/(^|\/)index$/, "");
      if (r == null) continue;
      r = "/" + r.split("/").filter((s) => !/^\(.*\)$/.test(s)).join("/");
      out.add(r.replace(/\/+$/, "") || "/");
    }
    if (out.size) break;
  }
  return [...out].sort((a, b) => (a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b))).slice(0, 12);
}

export async function detect(root = process.cwd()) {
  const pkg = (await readJson(path.join(root, "package.json"))) || {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const appJson = await readJson(path.join(root, "app.json"));
  const expo = appJson?.expo || (deps.expo ? {} : null);
  const notes = [];
  if (expo) {
    const scheme = Array.isArray(expo.scheme) ? expo.scheme[0] : expo.scheme;
    const pkgName = expo.android?.package;
    const rs = deps["expo-router"] ? await routes(root, "expo") : [];
    notes.push(`Expo app${deps["expo-router"] ? " with Expo Router" : ""}: screenshots on an Android emulator through adb (an iOS simulator works the same with "kind": "ios").`);
    if (!scheme) notes.push("No scheme in app.json: deep links to each screen need one (expo.scheme).");
    const steps = (rs.length ? rs : ["/"]).map((r) => ({ key: keyOf(r), title: titleOf(r), actions: scheme ? [{ open: `${scheme}://${r.replace(/^\//, "")}` }] : [{ launch: true }] }));
    return {
      notes,
      config: {
        platform: "mobile",
        device: { kind: "android", ...(pkgName ? { package: pkgName } : {}), ...(expo.ios?.bundleIdentifier ? { bundleId: expo.ios.bundleIdentifier } : {}) },
        settleMs: 1200,
        flows: [{ key: "screens", title: "Main screens", description: "Each screen of the app, opened by its deep link", steps }],
      },
    };
  }
  const android = await readFile(path.join(root, "android/app/build.gradle"), "utf8").catch(() => readFile(path.join(root, "android/app/build.gradle.kts"), "utf8").catch(() => ""));
  const appId = /applicationId\s*=?\s*["']([^"']+)/.exec(android)?.[1];
  if (appId) {
    notes.push("Native Android app: screenshots through adb.");
    return { notes, config: { platform: "mobile", device: { kind: "android", package: appId }, settleMs: 1200, flows: [{ key: "start", title: "Start", steps: [{ key: "launch", title: "First screen", actions: [{ launch: true }] }] }] } };
  }
  const kind = deps.next ? "next" : deps.vite ? "vite" : deps["@remix-run/react"] ? "remix" : deps.astro ? "astro" : "web";
  const port = { next: 3000, vite: 5173, remix: 3000, astro: 4321 }[kind] ?? 3000;
  const rs = await routes(root, kind);
  notes.push(`${kind === "web" ? "Web" : kind[0].toUpperCase() + kind.slice(1)} app: screenshots with Playwright at http://localhost:${port}. ${rs.length ? `${rs.length} route(s) found.` : "No routes found: add the screens by hand."}`);
  return {
    notes,
    config: {
      platform: "web",
      baseUrl: `http://localhost:${port}/`,
      allowHosts: ["localhost", "127.0.0.1", "*.vercel.app"],
      viewport: { width: 1280, height: 800 },
      mask: ["[data-sensitive]"],
      flows: [{ key: "pages", title: "Main pages", description: "Each page, signed out", steps: (rs.length ? rs : ["/"]).map((r) => ({ key: keyOf(r), title: titleOf(r), actions: [{ goto: r.replace(/^\//, "") || "." }] })) }],
    },
  };
}
