// A pull request as a review: title, description, screenshots in the description, code
// and the screens it touches. Read only, through `gh` (already signed in on this machine):
// it never writes to GitHub and Vistazo never sees a GitHub token.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { imageSize } from "./core.mjs";
import { impact, isScreen, readTree, screenName } from "./impact.mjs";

const gh = (args, opts = {}) => execFileSync("gh", args, { maxBuffer: 64e6, timeout: 60000, stdio: ["ignore", "pipe", "pipe"], ...opts });
const FIELDS = "number,title,body,author,state,isDraft,url,headRefName,headRefOid,baseRefName,additions,deletions,changedFiles,files,updatedAt";

/** A PR by number, link or branch (or the one of the current branch). */
export function readPr(ref, { cwd = process.cwd(), repo } = {}) {
  let p;
  try {
    p = JSON.parse(gh(["pr", "view", ...(ref ? [String(ref)] : []), ...(repo && !/^https?:/.test(ref ?? "") ? ["--repo", repo] : []), "--json", FIELDS], { cwd }).toString());
  } catch (e) {
    throw new Error(`Cannot read the PR with gh: ${String(e.stderr || e.message).trim().split("\n")[0]}`);
  }
  p.repo = /github[^/]*\/([^/]+\/[^/]+)\/pull\//.exec(p.url)?.[1];
  if (p.changedFiles > p.files.length && p.repo) {
    // gh stops at 100 files.
    const rows = gh(["api", "--paginate", `repos/${p.repo}/pulls/${p.number}/files?per_page=100`, "-q", ".[]|[.filename,.additions,.deletions,.status]|@json"], { cwd }).toString().trim().split("\n");
    p.files = rows.map((r) => JSON.parse(r)).map(([path, additions, deletions, status]) => ({ path, additions, deletions, changeType: status.toUpperCase() }));
  }
  return p;
}

export const listPrs = ({ cwd = process.cwd(), repo, author = "@me", limit = 30 } = {}) =>
  JSON.parse(gh(["pr", "list", ...(repo ? ["--repo", repo] : []), "--state", "open", ...(author === "all" ? [] : ["--author", author]), "--limit", String(limit), "--json", "number,updatedAt"], { cwd }).toString());

// ---------- Description ----------

const BEFORE = /^\W*(before|antes|old|abans|avant|base|current|actual)\b/i;
const AFTER = /^\W*(after|now|ahora|despu[eé]s|new|ara|apr[eè]s|this pr)\b/i;
const DESIGN = /^\W*(design|dise[nñ]o|figma|mock)/i;
const side = (h) => (BEFORE.test(h) ? "before" : AFTER.test(h) ? "after" : DESIGN.test(h) ? "design" : null);
const NOISE = /shields\.io|badge|avatars\.|\.svg(\?|$)/i;

function images(s) {
  const out = [];
  for (const m of s.matchAll(/<img\b[^>]*>|!\[([^\]]*)\]\(\s*<?([^\s)>]+)/gi)) {
    const src = m[2] ?? /\bsrc=["']([^"']+)/i.exec(m[0])?.[1];
    const alt = (m[1] ?? /\balt=["']([^"']*)/i.exec(m[0])?.[1] ?? "").trim();
    if (src && !NOISE.test(src)) out.push({ src: src.replace(/&amp;/g, "&"), alt: /^(image|img|screenshot|captura|imagen)?[\s\d_-]*$|\.(png|jpe?g|webp)$/i.test(alt) ? "" : alt });
  }
  return out;
}
const plain = (s) => s.replace(/<[^>]*>|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** Screens in a PR description: Before/After tables, and images under a heading. */
export function shotsInBody(body) {
  const lines = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const out = [];
  let heading = "", caption = "";
  const push = (x) => (x.before || x.after || x.design) && out.push(x);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = /^\s{0,3}#{1,6}\s+(.*)/.exec(l) ?? /^\s*\*\*([^*]+)\*\*:?\s*$/.exec(l);
    if (h) {
      heading = plain(h[1]);
      caption = "";
      continue;
    }
    if (/^\s*\|/.test(l) && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? "")) {
      const cols = cells(l).map((c) => side(plain(c)));
      const label = cols.findIndex((c) => !c);
      const from = out.length;
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        const row = cells(lines[i]).map(images);
        const name = label >= 0 ? plain(cells(lines[i])[label] ?? "") : "";
        if (!cols.some(Boolean)) {
          for (const im of row.flat()) push({ title: im.alt || name || caption || heading, after: im.src });
          continue;
        }
        const n = Math.max(0, ...row.filter((_, k) => cols[k]).map((r) => r.length));
        for (let k = 0; k < n; k++) {
          const x = { title: "" };
          cols.forEach((c, j) => c && row[j]?.[k] && ((x[c] ??= row[j][k].src), (x.title ||= row[j][k].alt)));
          x.title ||= name || caption || heading;
          push(x);
        }
      }
      // A small caption right under the table names its last row.
      const next = lines.slice(i, i + 3).map((s) => /<sub>(.*?)<\/sub>/i.exec(s)?.[1]).find(Boolean);
      if (next && out.length > from && !/files? changed/i.test(next)) out[out.length - 1].title = plain(next);
      i--;
      continue;
    }
    const ims = images(l);
    if (ims.length) for (const im of ims) push({ title: im.alt || plain(l) || caption || heading, [side(caption || heading) ?? "after"]: im.src });
    else if (l.trim()) caption = plain(l).slice(0, 160);
  }
  // "Before" and "After" as separate headings: pair them in order.
  const halves = { before: out.filter((x) => x.before && !x.after), after: out.filter((x) => x.after && !x.before) };
  if (halves.before.length && halves.before.length === halves.after.length && halves.before.every((x) => !side(x.title) || side(x.title) === "before"))
    halves.before.forEach((b, i) => {
      halves.after[i].before = b.before;
      if (side(halves.after[i].title)) halves.after[i].title = "";
      out.splice(out.indexOf(b), 1);
    });
  const GENERIC = /^(screenshots?|capturas?|before|after|antes|ahora|despu[eé]s|images?)( .*)?$/i;
  return out.map((x, i) => ({ ...x, title: (GENERIC.test(x.title) || !x.title ? `Screen ${i + 1}` : x.title).slice(0, 120) }));
}

const SECTION = /^\s{0,3}#{1,4}\s+(.*)$/;
function sections(body) {
  const out = [{ title: "", lines: [] }];
  for (const l of (body ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r/g, "").split("\n")) {
    const h = SECTION.exec(l);
    if (h) out.push({ title: plain(h[1]), lines: [] });
    else out[out.length - 1].lines.push(l);
  }
  return out;
}
const tidy = (ls) =>
  ls
    .filter((l) => !images(l).length && !/^\s*\|/.test(l) && !/^\s*[-*]\s*\[[ x]\]/i.test(l) && !/^\s*(\[[\w-]+\]:|🤖|<sub>|https?:\/\/\S+\s*$|(jira|horizon|linear|closes|fixes)\b.*:?.*(https?:|#\d))/i.test(l))
    .map((l) => l.replace(/<[^>]+>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/^(\s*)[*-]\s+/, "$1• "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** What a reviewer needs to know first: the summary section, without tables, links or checklists. */
export function summaryOf(body) {
  const ss = sections(body);
  const own = ss.find((s) => /^(summary|description|what|qu[eé]|resumen|overview|changes|descripci[oó]n)\b/i.test(s.title) && tidy(s.lines)) ?? ss.find((s) => tidy(s.lines));
  const t = own ? tidy(own.lines) : "";
  return t.length > 1200 ? t.slice(0, t.lastIndexOf("\n", 1200) > 400 ? t.lastIndexOf("\n", 1200) : 1200).trim() : t;
}

/** What is left to try, from the unticked boxes of the "how to test" section. */
export function testsOf(body) {
  return sections(body)
    .filter((s) => /test|prob|prueb|verif|qa\b/i.test(s.title))
    .flatMap((s) => s.lines.map((l) => /^\s*[-*]\s*\[ \]\s*(.+)/.exec(l)?.[1]).filter(Boolean))
    .map((t) => ({ title: plain(t).slice(0, 200) }))
    .filter((t) => t.title)
    .slice(0, 20);
}

// ---------- Images ----------

/** Downloads an image of the description. Only from GitHub: no other host is ever called. */
export function fetchImage(src, pr, cwd, cache = {}) {
  const blob = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\/([^/]+)\/([^?#]+)/.exec(src) ?? /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([^/]+)\/([^?#]+)/.exec(src);
  if (blob) {
    try {
      // The commit may already be here: no network at all.
      if (/^[0-9a-f]{40}$/.test(blob[2])) return execFileSync("git", ["show", `${blob[2]}:${decodeURIComponent(blob[3])}`], { cwd, maxBuffer: 64e6, stdio: ["ignore", "pipe", "ignore"] });
    } catch {}
    return gh(["api", "-H", "Accept: application/vnd.github.raw", `repos/${blob[1]}/contents/${blob[3]}?ref=${blob[2]}`], { cwd });
  }
  const up = /^https:\/\/(?:github\.com\/user-attachments\/assets|(?:private-)?user-images\.githubusercontent\.com\/\d+)\/(?:\d+-)?([0-9a-f-]{36})/.exec(src);
  if (!up) return null;
  // Uploads to a private repo: the API hands out links that expire.
  cache.html ??= gh(["api", "-H", "Accept: application/vnd.github.full+json", `repos/${pr.repo}/pulls/${pr.number}`, "-q", ".body_html"], { cwd }).toString();
  const signed = [...cache.html.matchAll(/src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")).find((u) => u.includes(up[1]));
  if (!signed || !/^https:\/\/[\w.-]+\.githubusercontent\.com\//.test(signed)) return null;
  return execFileSync("curl", ["-sfL", "--max-time", "30", "--", signed], { maxBuffer: 64e6 });
}

const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "screen";
export { slug };

/** The screenshots of the description as flows, with their "before" and design. */
export async function flowsFromBody(pr, { outDir, cwd = process.cwd(), log = console.error }) {
  await mkdir(outDir, { recursive: true });
  const sides = { after: [], before: [], design: [] };
  const used = new Set(), cache = {};
  for (const x of shotsInBody(pr.body)) {
    let key = slug(x.title);
    for (let n = 2; used.has(key); n++) key = `${slug(x.title)}-${n}`;
    used.add(key);
    for (const s of ["after", "before", "design"]) {
      if (!x[s]) continue;
      try {
        const buf = fetchImage(x[s], pr, cwd, cache);
        const ext = buf && (buf[0] === 0x89 ? "png" : buf[0] === 0xff ? "jpg" : buf.toString("ascii", 8, 12) === "WEBP" ? "webp" : null);
        if (!ext || !imageSize(buf).width) continue;
        const f = path.join(outDir, `${key}--${s}.${ext}`);
        await writeFile(f, buf);
        sides[s].push({ key, title: x.title, files: [f] });
      } catch (e) {
        log(`  (could not read an image of the description: ${String(e.message).split("\n")[0].slice(0, 120)})`);
      }
    }
  }
  const flow = (steps) => (steps.length ? [{ key: "screens", title: "Screens", steps }] : []);
  return { flows: flow(sides.after), base: flow(sides.before), design: flow(sides.design) };
}

// ---------- Code ----------

/**
 * The code side of the review: files changed, which screens they reach, which of those
 * screens have a screenshot here and which are missing one.
 */
export function codeOf({ files, cfg, flows, cwd = process.cwd(), ref, log = console.error }) {
  const list = files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions, status: { ADDED: "added", DELETED: "removed", REMOVED: "removed", RENAMED: "renamed" }[f.changeType] ?? "changed" }));
  const code = { files: list.slice(0, 300), total: list.length, screens: {}, missing: [], shared: [] };
  let im;
  try {
    im = impact(readTree(cwd, ref), files.map((f) => f.path), cfg);
  } catch {
    log("  (this commit is not on this machine: screens touched by the code not computed)");
    return code;
  }
  const shot = new Set();
  // Names meet halfway: "CreateDispatchContainer_Screen", "Create dispatch container".
  const norm = (v) => slug(v).replace(/[-_]/g, "").replace(/(step)?(screen|view|page)$/, "");
  const match = (s) => {
    const names = s.source ? [norm(path.posix.basename(s.source).replace(/\.[jt]sx?$/, ""))] : [norm(s.title), norm(s.key)];
    return im.screens.filter((x) => x.path === s.source || names.includes(norm(x.name)));
  };
  for (const f of flows)
    for (const s of f.steps) {
      const hit = match(s);
      hit.forEach((x) => shot.add(x.path));
      const fs = [...new Set(hit.flatMap((x) => x.files))];
      if (fs.length) code.screens[`${f.key}/${s.key}`] = fs.slice(0, 20);
    }
  code.missing = im.screens.filter((x) => !shot.has(x.path)).slice(0, 40).map((x) => ({ name: x.name, path: x.path, files: x.files.slice(0, 5), direct: x.direct }));
  code.shared = im.shared.slice(0, 40);
  return code;
}

/** What Vistazo shows of the PR itself. */
export const prInfo = (p) => ({
  number: p.number,
  title: p.title.slice(0, 250),
  author: p.author?.login ?? "",
  state: p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open",
  draft: !!p.isDraft,
  head: p.headRefName,
  base: p.baseRefName,
  additions: p.additions,
  deletions: p.deletions,
  files: p.changedFiles,
  sha: p.headRefOid,
});

/** Changes when there are other screenshots to show. */
export const digestOf = (parts) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);

/** The commit of the PR, brought from the remote if it is not here (nothing is checked out). */
export function haveCommit(p, cwd = process.cwd()) {
  const has = () => {
    try {
      execFileSync("git", ["cat-file", "-e", `${p.headRefOid}^{commit}`], { cwd, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (has()) return true;
  try {
    execFileSync("git", ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", p.headRefOid], { cwd, stdio: "ignore", timeout: 120000 });
  } catch {}
  return has();
}
export { isScreen, screenName };
