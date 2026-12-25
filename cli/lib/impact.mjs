// Which screens a change can touch: follows the imports from the changed files up to the
// files that are screens. No build and no extra packages: it reads the source, from the
// working tree or straight from a commit (so a PR can be read without checking it out).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { globRe } from "./globs.mjs";

const SRC = /\.(tsx?|jsx?|mjs|cjs|vue|svelte)$/;
const SKIP = /(^|\/)(node_modules|dist|build|\.next|coverage|__tests__|__mocks__|e2e)\/|\.(test|spec|stories|d)\.[a-z]+$/;
/** Files that are a screen when the config does not say: common names in Next, Expo and React Native. */
export const SCREENS = ["**/*Screen.{tsx,jsx}", "**/{screens,Screens}/**/index.{tsx,jsx}", "**/{screens,Screens}/*.{tsx,jsx}", "**/app/**/page.{tsx,jsx}", "**/pages/**/*.{tsx,jsx,vue}", "app/**/*.tsx", "src/app/**/*.tsx"];
/** A file behind more screens than this is shared: it says nothing about one screen. */
const SHARED = 12;

const git = (cwd, args, input) => execFileSync("git", args, { cwd, input, maxBuffer: 1024 * 1024 * 512, stdio: ["pipe", "pipe", "ignore"] });

/** Source files of the repo: { path → text }. With `ref`, as they are in that commit. */
export function readTree(cwd, ref) {
  const wanted = (f) => (SRC.test(f) && !SKIP.test(f)) || /(^|\/)(tsconfig|jsconfig|package)\.json$/.test(f);
  const files = new Map();
  if (!ref) {
    for (const f of git(cwd, ["ls-files", "-co", "--exclude-standard", "-z"]).toString().split("\0").filter((f) => f && wanted(f) && !f.includes("node_modules/")))
      try {
        files.set(f, readFileSync(path.join(cwd, f), "utf8"));
      } catch {} // deleted in the working tree
    return files;
  }
  const names = git(cwd, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", ref]).toString().split("\0").filter((f) => f && wanted(f) && !f.includes("\n"));
  const out = git(cwd, ["cat-file", "--batch"], names.map((f) => `${ref}:${f}\n`).join(""));
  let at = 0;
  for (const f of names) {
    const nl = out.indexOf(10, at);
    const size = Number(out.toString("utf8", at, nl).split(" ")[2]);
    if (!Number.isFinite(size)) {
      at = nl + 1;
      continue;
    }
    files.set(f, out.toString("utf8", nl + 1, nl + 1 + size));
    at = nl + 2 + size;
  }
  return files;
}

const loose = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    try {
      return JSON.parse(s.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : "")).replace(/,(\s*[}\]])/g, "$1"));
    } catch {
      return {};
    }
  }
};

/** Imports and re-exports of a file. `names: null` = the whole module. */
function parse(text) {
  const imports = [], reexports = [];
  for (const m of text.matchAll(/(?:^|[\n;])\s*(import|export)\s+(type\s+)?((?:[\w$*\s,]|\{[^}]*\})*?)\s*from\s*["']([^"'\n]+)["']/g)) {
    if (m[2]) continue; // types leave no trace on screen
    const braces = /\{([^}]*)\}/.exec(m[3]);
    const names = (braces?.[1] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !/^type\s/.test(s))
      .map((s) => s.split(/\s+as\s+/));
    const outside = m[3].replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    if (m[1] === "export") reexports.push({ spec: m[4], all: /\*/.test(outside), as: /\*\s+as\s+([\w$]+)/.exec(outside)?.[1], names: new Map(names.map(([a, b]) => [b ?? a, a])) });
    else if (/\*/.test(outside)) imports.push({ spec: m[4], names: null });
    else if (names.length || outside) imports.push({ spec: m[4], names: [...names.map(([a]) => a), ...(outside ? ["default"] : [])] });
  }
  for (const m of text.matchAll(/(?:^|[\n;])\s*import\s+["']([^"'\n]+)["']|\b(?:require|import)\(\s*["']([^"'\n]+)["']\s*\)/g)) imports.push({ spec: m[1] ?? m[2], names: null });
  return { imports, reexports };
}
const declares = (text, name) => (name === "default" ? /\bexport\s+default\b/.test(text) : new RegExp(`\\bexport\\s+(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?(?:const|let|var|function\\*?|class|enum)\\s+${name.replace(/\$/g, "\\$")}\\b|\\bexport\\s*\\{[^}]*\\b${name.replace(/\$/g, "\\$")}\\b[^}]*\\}(?!\\s*from)`).test(text));

/** Who imports whom. Barrels (index files that only re-export) are seen through. */
export function graph(files) {
  const EXT = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".vue", ".svelte", ".native.tsx", ".native.ts", ".android.tsx", ".ios.tsx", ".web.tsx"];
  const asFile = (p) => {
    const n = path.posix.normalize(p);
    if (files.has(n) && SRC.test(n)) return n;
    const bare = n.replace(/\.(js|jsx|mjs)$/, "");
    for (const b of n === bare ? [n] : [bare, n]) {
      for (const e of EXT) if (files.has(b + e)) return b + e;
      for (const e of EXT) if (files.has(`${b}/index${e}`)) return `${b}/index${e}`;
    }
  };
  // Path aliases of each tsconfig, nearest first; workspace packages by name.
  const configs = [], packages = new Map();
  for (const [f, text] of files) {
    const dir = path.posix.dirname(f);
    if (/(^|\/)[tj]sconfig\.json$/.test(f)) {
      const c = loose(text).compilerOptions ?? {};
      if (c.paths || c.baseUrl) configs.push({ dir: dir === "." ? "" : dir + "/", base: path.posix.join(dir, c.baseUrl ?? "."), based: !!c.baseUrl, paths: Object.entries(c.paths ?? {}) });
    } else if (/(^|\/)package\.json$/.test(f)) {
      const p = loose(text);
      if (p.name) packages.set(p.name, { dir, main: typeof p.main === "string" ? p.main : "" });
    }
  }
  configs.sort((a, b) => b.dir.length - a.dir.length);
  const resolve = (from, spec) => {
    if (spec.startsWith(".")) return asFile(path.posix.join(path.posix.dirname(from), spec));
    const c = configs.find((x) => from.startsWith(x.dir));
    for (const [pat, targets] of c?.paths ?? []) {
      const [a, b = ""] = pat.split("*");
      const star = pat.includes("*") ? (spec.startsWith(a) && spec.endsWith(b) ? spec.slice(a.length, spec.length - b.length) : null) : spec === pat ? "" : null;
      if (star === null) continue;
      for (const t of [].concat(targets)) {
        const hit = asFile(path.posix.join(c.base, t.replace("*", star)));
        if (hit) return hit;
      }
    }
    for (const [name, p] of packages) {
      if (spec !== name && !spec.startsWith(name + "/")) continue;
      const rest = spec.slice(name.length + 1);
      for (const t of rest ? [rest, `src/${rest}`] : [p.main, "src/index", "index", "src"]) {
        const hit = t && asFile(path.posix.join(p.dir, t));
        if (hit) return hit;
      }
    }
    return c?.based ? asFile(path.posix.join(c.base, spec)) : undefined;
  };
  const parsed = new Map();
  for (const [f, text] of files) if (SRC.test(f)) parsed.set(f, parse(text));
  /** The file that really defines what `file` exports as `name`. */
  const origin = (file, name, seen = new Set()) => {
    if (seen.has(file + name)) return file;
    seen.add(file + name);
    const re = parsed.get(file)?.reexports ?? [];
    for (const r of re) {
      const to = (r.names.has(name) || r.as === name) && resolve(file, r.spec);
      if (to) return r.as === name ? to : origin(to, r.names.get(name), seen);
    }
    if (!re.some((r) => r.all && !r.as) || declares(files.get(file), name)) return file;
    for (const r of re) {
      const to = r.all && !r.as && resolve(file, r.spec);
      if (!to) continue;
      const o = origin(to, name, seen);
      if (declares(files.get(o), name)) return o;
    }
    return file;
  };
  const importers = new Map();
  const add = (to, from) => to && to !== from && (importers.get(to) ?? importers.set(to, new Set()).get(to)).add(from);
  for (const [f, p] of parsed) {
    for (const i of p.imports) {
      const to = resolve(f, i.spec);
      if (!to) continue;
      if (i.names) for (const n of i.names) add(origin(to, n), f);
      else add(to, f);
    }
    for (const r of p.reexports) if (r.all || r.names.size) add(resolve(f, r.spec), f);
  }
  // A barrel passes nothing on by itself: whoever uses it was already linked to the origin.
  const barrel = (f) => {
    const p = parsed.get(f);
    return p.reexports.length > 0 && !p.imports.length && !/\bexport\s+(default|const|let|function|class|enum)\b/.test(files.get(f));
  };
  return { importers, barrel };
}

/** Does the change touch anything someone could see? */
export const visible = (paths) => paths.some((f) => /\.(tsx|jsx|vue|svelte|css|scss|less)$/.test(f) && !SKIP.test(f));

export const isScreen = (cfg) => {
  const res = (cfg.screens?.length ? cfg.screens : SCREENS).map(globRe);
  return (f) => !SKIP.test(f) && !/(^|\/)(_?layout|_app|_document)\.[jt]sx?$/.test(f) && res.some((r) => r.test(f));
};

/** "src/features/orders/OrderDetailScreen.tsx" → "Order detail". */
export function screenName(file) {
  const parts = file.replace(/\.[^.]+$/, "").replace(/\.(native|android|ios|web)$/, "").split("/").filter((p) => !/^\(.*\)$/.test(p));
  let n = parts.pop();
  if (/^(index|page)$/i.test(n)) n = parts.pop() ?? n;
  const w = n.replace(/(Step)?(Screen|View|Page)$/, "") || n;
  const s = w.replace(/[[\]]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Screens the changed files reach: { screens: [{ path, name, files, direct }], shared: [files] }.
 * `direct`: the PR edits the screen or a file next to it, not just something it uses.
 * Going up stops at the first screen, so a change in a button of the cart says "Cart",
 * not every page that links to it. Files behind too many screens are set apart as shared.
 */
export function impact(files, changed, cfg = {}) {
  const { importers, barrel } = graph(files);
  const screen = isScreen(cfg);
  const by = new Map();
  const shared = [];
  for (const f of changed) {
    if (!files.has(f) || !SRC.test(f)) continue;
    const seen = new Set([f]), hits = new Set();
    const queue = [f];
    while (queue.length) {
      const x = queue.shift();
      if (screen(x)) {
        hits.add(x);
        continue;
      }
      if (x !== f && barrel(x)) continue;
      for (const i of importers.get(x) ?? []) if (!seen.has(i)) seen.add(i), queue.push(i);
    }
    if (hits.size > SHARED) shared.push(f);
    else for (const h of hits) (by.get(h) ?? by.set(h, []).get(h)).push(f);
  }
  // Next to the screen, or in its feature: features/cart/screens/X and features/cart/components/Y.
  const home = (s) => path.posix.dirname(s).replace(/\/(screens?|views?|pages?)(\/.*)?$/i, "");
  const near = (s, f) => (s === f ? 0 : path.posix.dirname(s) === path.posix.dirname(f) || (home(s).split("/").length > 2 && f.startsWith(home(s) + "/")) ? 1 : 2);
  const screens = [...by].map(([p, fs]) => ({ path: p, name: screenName(p), files: fs.sort((a, b) => near(p, a) - near(p, b) || a.localeCompare(b)), direct: fs.some((f) => near(p, f) < 2) }));
  // The screens the PR edits first, then the ones it only reaches through something else.
  screens.sort((a, b) => near(a.path, a.files[0]) - near(b.path, b.files[0]) || b.files.length - a.files.length);
  return { screens, shared };
}
