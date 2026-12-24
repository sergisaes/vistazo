// `vistazo page`: one review as a static page (index.html + images) that reads at a
// glance: each screen before and now, every round of the design, and what is missing.
// It needs no server and calls nobody: host the folder wherever the team already is.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { imageSize } from "./core.mjs";

const KINDS = ["new", "changed", "same", "removed"];
const KEY = /^[a-z0-9][a-z0-9-]*$/;
const TEXT = {
  en: {
    before: "Before", now: "Now", new: "New", changed: "Changed", same: "Same", removed: "Removed",
    counts: { changed: ["changed", "changed"], new: ["new", "new"], removed: ["removed", "removed"], same: ["same", "same"] },
    what: "What changes", tabChanges: "Changes", tabBefore: "How it was", tabNow: "How it is now",
    noBefore: "This screen did not exist", noBeforeShot: "No screenshot of the old screen", noNowShot: "No screenshot of the new screen", gone: "This screen is gone", couldNot: "This could not be done before",
    rounds: "Rounds", prev: "Previous", next: "Next", screens: "Screens", zoom: "Enlarge", close: "Close", of: "of", side: "Version shown", viewed: "Viewed", seen: "viewed", comment: "Comment here",
    hint: "Click a screenshot to comment. Drag to mark an area.", hintTap: "Tap a screenshot to comment.", open: "comments",
  },
  es: {
    before: "Antes", now: "Ahora", new: "Nueva", changed: "Cambia", same: "Igual", removed: "Eliminada",
    counts: { changed: ["cambia", "cambian"], new: ["nueva", "nuevas"], removed: ["eliminada", "eliminadas"], same: ["igual", "iguales"] },
    what: "Qué cambia", tabChanges: "Cambios", tabBefore: "Función de antes", tabNow: "Función de ahora",
    noBefore: "Esta pantalla no existía", noBeforeShot: "Sin captura de la pantalla anterior", noNowShot: "Sin captura de la pantalla nueva", gone: "Esta pantalla desaparece", couldNot: "Antes no se podía hacer",
    rounds: "Rondas", prev: "Anterior", next: "Siguiente", screens: "Pantallas", zoom: "Ampliar", close: "Cerrar", of: "de", side: "Versión que se ve", viewed: "Visto", seen: "vistas", comment: "Comentar aquí",
    hint: "Haz clic en una captura para comentar. Arrastra para marcar una zona.", hintTap: "Toca una captura para comentar.", open: "comentarios",
  },
};

const fail = (m) => {
  throw new Error(`Review file: ${m}`);
};

/** Checks the review file and fills in what can be worked out. Pure: reads no images. */
export function normalizeReview(r) {
  if (!r?.title) fail('missing "title"');
  const lang = r.lang || "en";
  if (!TEXT[lang]) fail(`"lang" must be one of ${Object.keys(TEXT).join(", ")}`);
  const versions = r.versions?.length ? r.versions : [{ key: "before" }, { key: "now" }];
  const ids = versions.map((v) => v.key);
  if (ids.length < 2 || new Set(ids).size !== ids.length) fail('"versions" needs two or more different keys, oldest first');
  const [base] = ids;
  const last = ids.at(-1);
  const seen = new Set();
  const flows = (r.flows || []).map((f) => ({
    title: f.title || "",
    note: f.note || "",
    screens: (f.screens || []).map((s) => {
      if (!KEY.test(s.key || "")) fail(`screen key "${s.key}": use lowercase letters, digits and hyphens (it goes in the link)`);
      if (/^(changes$|before-|now-|comment)/.test(s.key)) fail(`screen key "${s.key}" is reserved`);
      if (seen.has(s.key)) fail(`screen "${s.key}" is there twice`);
      seen.add(s.key);
      const shots = {};
      for (const [k, v] of Object.entries(s.shots || {})) {
        if (!ids.includes(k)) fail(`screen "${s.key}": version "${k}" is not in "versions"`);
        shots[k] = typeof v === "string" ? { src: v } : v;
        if (!shots[k]?.src) fail(`screen "${s.key}", version "${k}": missing "src"`);
      }
      if (!Object.keys(shots).length) fail(`screen "${s.key}" has no screenshots`);
      const later = ids.slice(1).some((k) => shots[k]);
      // Without a word from the author, only what the screenshots prove.
      const kind = s.kind || (!shots[base] ? "new" : later ? "changed" : fail(`screen "${s.key}" has only a "${base}" screenshot: say "kind": "removed", "changed" or "same"`));
      if (!KINDS.includes(kind)) fail(`screen "${s.key}": "kind" must be one of ${KINDS.join(", ")}`);
      if (kind === "new" && shots[base]) fail(`screen "${s.key}" is "new" but has a "${base}" screenshot`);
      if (kind === "removed" && later) fail(`screen "${s.key}" is "removed" but has a later screenshot`);
      return { key: s.key, title: s.title || s.key, note: s.note || "", caveat: s.caveat || "", kind, shots };
    }),
  }));
  if (!seen.size) fail("no screens");
  const screens = Object.fromEntries(flows.flatMap((f) => f.screens).map((s) => [s.key, s]));
  const changes = (r.changes || []).map((c) => (typeof c === "string" ? { text: c } : c));
  for (const c of changes) if (c.screen && !screens[c.screen]) fail(`"changes": there is no screen "${c.screen}"`);
  // The whole function, start to end, as it was and as it is. A step is a screen of the
  // review, a screenshot of its own, or only words.
  const names = new Set();
  const journeys = (r.journeys || []).map((j) => {
    if (!KEY.test(j.key || "") || names.has(j.key)) fail(`journey key "${j.key}": lowercase letters, digits and hyphens, once each`);
    names.add(j.key);
    const side = (name) => {
      const stepKeys = new Set();
      return (j[name] || []).map((st) => {
        if (st.screen) {
          const s = screens[st.screen] || fail(`journey "${j.key}": there is no screen "${st.screen}"`);
          const version = name === "before" ? base : ids.slice(1).filter((k) => s.shots[k]).at(-1);
          if (!s.shots[version]) fail(`journey "${j.key}": screen "${st.screen}" has no "${name}" screenshot`);
          return { title: st.title || s.title, note: st.note || "", id: `${s.key}/${version}`, shot: s.shots[version] };
        }
        if (!st.title) fail(`journey "${j.key}": a step has no title`);
        if (!st.shot) return { title: st.title, note: st.note || "" };
        // Comments hang from this name: it must not depend on the position.
        if (!KEY.test(st.key || "") || stepKeys.has(st.key)) fail(`journey "${j.key}", step "${st.title}": needs its own "key"`);
        stepKeys.add(st.key);
        return { title: st.title, note: st.note || "", id: `${j.key}.${name}.${st.key}`, shot: typeof st.shot === "string" ? { src: st.shot } : st.shot };
      });
    };
    const out = { key: j.key, title: j.title || j.key, noteBefore: j.noteBefore || "", noteNow: j.noteNow || "", before: side("before"), now: side("now") };
    if (!out.now.length && !out.before.length) fail(`journey "${j.key}" is empty`);
    return out;
  });
  for (const l of r.links || []) if (!/^https:\/\//.test(l.url || "")) fail(`link "${l.label}": only https`);
  const { accent, accentDark, font } = r.theme || {};
  for (const c of [accent, accentDark]) if (c && !/^#[0-9a-f]{6}$/i.test(c)) fail(`"theme": ${c} is not a #rrggbb color`);
  if (font && !/^[A-Za-z0-9 ]+$/.test(font)) fail('"theme.font" must be the name of a Google Font');
  if (r.state && !["draft", "review", "done"].includes(r.state.kind)) fail('"state.kind" must be draft, review or done');
  return {
    lang,
    title: r.title,
    summary: r.summary || "",
    state: r.state || null,
    facts: r.facts || [],
    links: r.links || [],
    notes: r.notes || [],
    changes,
    journeys,
    theme: { accent: accent || "#c2410c", accentDark: accentDark || accent || "#fb923c", font: font || "" },
    versions: versions.map((v) => ({ key: v.key, label: v.label || (v.key === base ? TEXT[lang].before : v.key === last ? TEXT[lang].now : v.key), note: v.note || "" })),
    flows,
  };
}

/** Pixel boxes on the original screenshot → percentages of the cropped one. */
export function marksToPercent(marks, [cx, cy, cw, ch]) {
  const r = (n) => Math.round(n * 100) / 100;
  return (marks || []).flatMap(([x, y, w, h]) => {
    const x0 = Math.max(x, cx), y0 = Math.max(y, cy);
    const x1 = Math.min(x + w, cx + cw), y1 = Math.min(y + h, cy + ch);
    return x1 > x0 && y1 > y0 ? [[r(((x0 - cx) / cw) * 100), r(((y0 - cy) / ch) * 100), r(((x1 - x0) / cw) * 100), r(((y1 - y0) / ch) * 100)]] : [];
  });
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The page. All review text travels as JSON and is written with textContent. */
export function renderPage(review, template) {
  const { theme } = review;
  const vars = {
    LANG: review.lang,
    TITLE: esc(review.title),
    ABOUT: esc(`${review.title}. ${review.summary}`.slice(0, 500)),
    FONT_LINK: theme.font ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${theme.font.replace(/ /g, "+")}:wght@400;500;600&display=swap">` : "",
    FONT: theme.font ? `"${theme.font}",` : "",
    ACCENT: theme.accent,
    ACCENT_DARK: theme.accentDark,
    // "<" escaped: no text can close the script element.
    DATA: JSON.stringify({ ...review, theme: undefined, t: TEXT[review.lang] }).replace(/</g, "\\u003c"),
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => vars[k]);
}

async function loadSharp() {
  try {
    return (await import("sharp")).default;
  } catch {
    return null;
  }
}

/** review.json → folder with index.html and its images. */
export async function buildPage(file, outDir, { log = () => {} } = {}) {
  const raw = JSON.parse(await readFile(file, "utf8"));
  const review = normalizeReview(raw);
  const dir = path.dirname(path.resolve(file));
  const sharp = await loadSharp();
  if (!sharp) log("  · sharp is not installed: images are copied as they are");
  await mkdir(path.join(outDir, "img"), { recursive: true });
  const files = new Set();
  const done = new Map(); // a screenshot shared by a screen and a journey is worked out once

  const take = async (shot, where) => {
    if (done.has(shot)) return done.get(shot);
    const src = path.resolve(dir, shot.src);
    const buf = await readFile(src).catch(() => fail(`${where}: cannot read ${src}`));
    const size = imageSize(buf);
    if (!size.width) fail(`${src} is not a PNG, JPEG or WebP`);
    const crop = shot.crop || raw.crops?.[`${size.width}x${size.height}`] || [0, 0, size.width, size.height];
    const [x, y, w, h] = crop;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > size.width || y + h > size.height) fail(`${src}: the crop does not fit in ${size.width}×${size.height}`);
    if ((w !== size.width || h !== size.height || shot.mask?.length) && !sharp) fail("cropping and masking need sharp (npm i sharp)");
    const id = createHash("sha256").update(buf).update(JSON.stringify([crop, shot.mask || []])).digest("hex").slice(0, 12);
    const name = `img/${id}${sharp ? ".webp" : path.extname(src).toLowerCase()}`;
    if (!files.has(name)) {
      if (sharp) {
        // Masked first and flattened: what is under a mask never reaches the page.
        const covers = (shot.mask || []).map(([left, top, width, height]) => ({ input: { create: { width, height, channels: 3, background: "#8a8a92" } }, left, top }));
        const flat = await sharp(buf).composite(covers).png().toBuffer();
        await sharp(flat).extract({ left: x, top: y, width: w, height: h }).resize({ width: w > h ? 1600 : 760, withoutEnlargement: true }).webp({ quality: 84 }).toFile(path.join(outDir, name));
      } else await copyFile(src, path.join(outDir, name));
      files.add(name);
    }
    const out = { src: name, w, h, file: path.basename(src), marks: marksToPercent(shot.marks, crop) };
    done.set(shot, out);
    return out;
  };
  for (const s of review.flows.flatMap((f) => f.screens)) for (const v of Object.keys(s.shots)) s.shots[v] = await take(s.shots[v], `screen "${s.key}"`);
  for (const j of review.journeys) for (const st of [...j.before, ...j.now]) if (st.shot) st.shot = await take(st.shot, `journey "${j.key}"`);
  const template = await readFile(new URL("./page.template.html", import.meta.url), "utf8");
  await writeFile(path.join(outDir, "index.html"), renderPage(review, template));
  return { index: path.join(outDir, "index.html"), files: ["index.html", ...files], screens: review.flows.reduce((n, f) => n + f.screens.length, 0) };
}
