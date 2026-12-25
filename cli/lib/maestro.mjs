// Maestro tests as a source of screens: the flows say which screenshots they take and in
// what order, a run leaves the files. A test run becomes a review without writing anything.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { slug } from "./pr.mjs";

const words = (s) => {
  const t = s.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Screens each Maestro flow photographs: [{ key, title, steps: [{ name, title, source }] }]. */
export async function maestroFlows(dir) {
  const out = [];
  const names = (await readdir(dir, { recursive: true })).filter((f) => /\.ya?ml$/.test(f) && !path.basename(f).startsWith("_")).sort();
  for (const n of names) {
    const text = await readFile(path.join(dir, n), "utf8");
    const base = path.basename(n).replace(/\.ya?ml$/, "");
    const steps = [];
    let source;
    for (const m of text.replace(/^\s*#.*$/gm, "").matchAll(/["']?screen:([\w-]+)["']?|takeScreenshot:\s*(?:\n\s+path:\s*)?["']?([^"'\n]+?)["']?\s*(?:\n|$)/g)) {
      if (m[1]) source = m[1];
      else if (!steps.some((s) => s.name === m[2])) {
        // "login-02-email-only" inside login.yaml is "Email only".
        const short = m[2].replace(new RegExp(`^${base.replace(/[^\w-]/g, ".")}[-_]*`, "i"), "").replace(/^\d+[-_]*/, "");
        steps.push({ name: m[2], title: words(short.replace(/^.*[-_]\d+[-_]+(?=\D)/, "")) || words(base), ...(source ? { source } : {}) });
      }
    }
    if (steps.length) out.push({ key: slug(base), title: /^name:\s*["']?(.+?)["']?\s*$/m.exec(text)?.[1] ?? words(base), steps });
  }
  return out;
}

/** Files of a run folder matched with the flows that took them. Null: nothing matches. */
export async function fromMaestro(runDir, flowsDir) {
  const files = new Map();
  for (const f of (await readdir(runDir, { recursive: true })).filter((x) => /\.(png|jpe?g|webp)$/i.test(x)).sort()) files.set(path.basename(f).replace(/\.\w+$/, ""), path.join(runDir, f)); // a retry replaces the first try
  const flows = (await maestroFlows(flowsDir))
    .map((f) => ({ key: f.key, title: f.title, steps: f.steps.filter((s) => files.has(path.basename(s.name))).map((s) => ({ key: slug(s.name), title: s.title, source: s.source, files: [files.get(path.basename(s.name))] })) }))
    .filter((f) => f.steps.length);
  return flows.length ? flows : null;
}
