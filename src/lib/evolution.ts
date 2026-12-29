// How a design evolves: every version of a concept, screen by screen. Pure, used by the
// Versions tab and by the server.
import type { Asset, Comment, Flow, Revision } from "./model";

export type SlimShot = Pick<Asset, "id" | "pathname" | "width" | "height">;
export type SlimFlow = { key: string; title: string; steps: { key: string; title: string; notes?: string; shot?: SlimShot }[] };

/** A version's screens without what only the comparison needs (texts, areas to skip…). */
export const slimFlows = (flows: Flow[]): SlimFlow[] =>
  flows.map((f) => ({
    key: f.key,
    title: f.title,
    steps: f.steps.map((s) => {
      const a = s.assets.find((x) => x.kind === "image");
      return {
        key: s.key,
        title: s.title,
        ...(s.notes ? { notes: s.notes } : {}),
        ...(a ? { shot: { id: a.id, pathname: a.pathname, ...(a.width ? { width: a.width } : {}), ...(a.height ? { height: a.height } : {}) } } : {}),
      };
    }),
  }));

export type Stop = { version: number; shot: SlimShot };
/** One screen and what it looked like in each version that shows it (0 = before). */
export type Screen = { key: string; flowKey: string; stepKey: string; flow: string; step: string; notes?: string; stops: Stop[] };

type V = { number: number; flows: SlimFlow[] };

/**
 * Screens that were designed more than once, in flow order. A version that sends the very
 * same image again adds nothing, and a screen shared by several flows shows once.
 */
export function evolve(versions: V[], before?: { flows: SlimFlow[] } | null): Screen[] {
  const line = [...(before ? [{ number: 0, flows: before.flows }] : []), ...[...versions].sort((a, b) => a.number - b.number)];
  const out = new Map<string, Screen>();
  // Newest first: titles and order are the ones of the current design.
  for (const v of [...line].reverse())
    for (const f of v.flows)
      for (const s of f.steps) {
        if (!s.shot) continue;
        const key = `${f.key}/${s.key}`;
        const sc = out.get(key) ?? { key, flowKey: f.key, stepKey: s.key, flow: f.title, step: s.title, ...(s.notes ? { notes: s.notes } : {}), stops: [] };
        sc.stops.unshift({ version: v.number, shot: s.shot });
        out.set(key, sc);
      }
  const seen = new Set<string>();
  return [...out.values()]
    .map((s) => ({ ...s, stops: s.stops.filter((x, i) => i === 0 || x.shot.pathname !== s.stops[i - 1].shot.pathname) }))
    .filter((s) => {
      const k = s.stops.map((x) => x.shot.pathname).join("|");
      return !seen.has(k) && !!seen.add(k);
    });
}

/** The version a comment is about: the one whose screenshot it points at (0 = before). */
export function versionOf(c: Pick<Comment, "anchor" | "originRevisionNumber">, versions: V[], before?: { flows: SlimFlow[] } | null): number {
  const path = c.anchor.type === "asset" ? c.anchor.pathname : undefined;
  if (!path) return c.originRevisionNumber;
  const has = (flows: SlimFlow[]) => flows.some((f) => f.steps.some((s) => s.shot?.pathname === path));
  const own = versions.find((v) => v.number === c.originRevisionNumber);
  if (own && has(own.flows)) return own.number;
  const other = versions.find((v) => has(v.flows));
  if (other) return other.number;
  return before && has(before.flows) ? 0 : c.originRevisionNumber;
}

/** Said about the latest version, or after it came out (on an older design, say): it needs an answer now. */
export const isFresh = (c: Pick<Comment, "originRevisionId" | "createdAt">, latest: Pick<Revision, "id" | "createdAt">) => c.originRevisionId === latest.id || c.createdAt > latest.createdAt;

/** "fix(cart): show boxes (#AT-3160)" is a commit; the design it is about is "Show boxes". */
export function conceptTitle(title: string): string {
  const m = /^(?:feat|fix|refactor|chore|perf|style|docs|test|build|ci|revert)(?:\([^)]*\))?!?:\s*(.+)$/i.exec(title);
  if (!m) return title;
  const t = m[1].replace(/\s*\(#?[A-Z]*-?\d+\)\s*$/i, "").trim() || m[1];
  return t[0].toUpperCase() + t.slice(1);
}

export type DesignLink = { label: string; url: string };

/** What a link opens, when nobody named it. */
export function linkName(url: string): string {
  try {
    const u = new URL(url);
    if (/(^|\.)claude\.ai$/.test(u.host)) return "Artifact";
    if (/(^|\.)figma\.com$/.test(u.host)) return "Figma";
    return u.host.replace(/^www\./, "");
  } catch {
    return "Link";
  }
}

/** Where a version's design can be seen in the browser: artifacts, Figma, a live preview. */
export const linksOf = (r: Pick<Revision, "liveUrl" | "previews">): DesignLink[] => [
  ...(r.previews ?? []).filter((p) => p.kind === "web" && /^https?:\/\//i.test(p.url)).map((p) => ({ label: p.label || linkName(p.url), url: p.url })),
  ...(r.liveUrl && /^https?:\/\//i.test(r.liveUrl) ? [{ label: "Live", url: r.liveUrl }] : []),
];
