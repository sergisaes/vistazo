"use client";
import {
  ArrowLeft,
  ArrowRight,
  ArrowsLeftRight,
  CaretRight,
  Check,
  Columns,
  DownloadSimple,
  Play,
  Scan,
  SelectionAll,
  StackSimple,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fileUrl } from "@/lib/client";
import { changeText } from "@/lib/explain";
import type { Asset, Revision } from "@/lib/model";
import { distinct, pairOf } from "@/lib/pairs";
import {
  isPortrait,
  rk,
  serverResults,
  statusOf,
  useComparisons,
  useStablePairs,
  type Box,
  type Pair,
  type Result,
  type Shots,
} from "./compare";
import { Missing, NoShots, ScreenCode } from "./Code";
import { Item } from "./CommentList";
import Pins from "./Pins";
import { ChangeBadge, Frame } from "./Shot";
import type { Tool } from "./Sketch";
import type { Ctx } from "./types";

/** What the current version is compared with. */
type Base =
  | { kind: "version"; id: string; number: number }
  | { kind: "baseline" }
  | { kind: "branch" };
type BaselineData = { baseline: Shots; reviews: number; closedReviews: number };

/**
 * Changes: first what changes, in words; then every screen before and after, one below the
 * other like the files of a pull request. Screens that did not change stay folded.
 */
export default function DiffView({
  ctx,
  prev,
  cur,
  versions,
  reviewId,
  canBaseline,
  mobileApp,
  initial,
  lead,
  tool,
  tools,
  side,
}: {
  /** Shown last on the top row: opens the comments, the kit and the tests. */
  side?: React.ReactNode;
  /** Shown first on the top row (the view switcher), so the comparison fits in one line. */
  lead?: React.ReactNode;
  /** Comment tool in use, and its picker (one for every screenshot on the page). */
  tool: Tool;
  tools: React.ReactNode;
  ctx: Ctx;
  prev: Revision | null;
  cur: Revision;
  versions: { id: string; number: number }[];
  reviewId: string;
  canBaseline: boolean;
  mobileApp: boolean;
  initial?: string | null;
}) {
  const earlier = versions
    .filter((v) => v.number < cur.number)
    .sort((a, b) => b.number - a.number);
  const branch = cur.base?.flows.length ? cur.base : null;
  const [base, setBase] = useState<Base | null>(
    branch
      ? { kind: "branch" }
      : prev
        ? { kind: "version", id: prev.id, number: prev.number }
        : canBaseline
          ? { kind: "baseline" }
          : null,
  );
  const [loaded, setLoaded] = useState<Record<string, Revision>>(
    prev ? { [prev.id]: prev } : {},
  );
  const [baseline, setBaseline] = useState<BaselineData | null>(null);
  const [error, setError] = useState("");

  const baseId = base?.kind === "version" ? base.id : null;
  const needBaseline = base?.kind === "baseline";
  useEffect(() => {
    let alive = true;
    if (baseId && !loaded[baseId])
      api<{ revision: Revision }>(`/api/revisions/${baseId}`)
        .then(
          (r) => alive && setLoaded((x) => ({ ...x, [baseId]: r.revision })),
        )
        .catch((e) => alive && setError(e.message));
    if (needBaseline && !baseline)
      api<BaselineData>(`/api/reviews/${reviewId}/baseline?revision=${cur.id}`)
        .then((r) => alive && setBaseline(r))
        .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [baseId, needBaseline, loaded, baseline, reviewId, cur.id]);

  const from: Shots | null =
    base?.kind === "branch"
      ? branch
      : base?.kind === "baseline"
        ? (baseline?.baseline ?? null)
        : baseId
          ? (loaded[baseId] ?? null)
          : null;
  const fromLabel =
    base?.kind === "branch"
      ? branch!.label
      : base?.kind === "baseline"
        ? "Before"
        : base
          ? `v${base.number}`
          : "";
  const every = useStablePairs(from, cur, base?.kind !== "baseline");
  const ps = useMemo(() => distinct(every), [every]);
  // The design of a screen: same flow/step keys as the version.
  const designOf = (key: string) => {
    const [f, st] = key.split("/");
    return cur.design?.flows.find((x) => x.key === f)?.steps.find((x) => x.key === st)?.assets.find((a) => a.kind === "image");
  };
  const known = useMemo(() => serverResults(cur), [cur]);
  const results = useComparisons(ps, known);
  const [mode, setMode] = useState<Mode>("side");
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(false);
  const [viewed, setViewed] = useViewed(reviewId);
  const isViewed = (p: Pair) => viewed[p.key] === rk(p);
  // One screen at a time, filling the window. It lives in the link: ?review=changes&present
  const [at, setAt] = useState<number | null>(() => (typeof location !== "undefined" && new URLSearchParams(location.search).has("present") ? 0 : null));
  const present = useCallback((i: number | null) => {
    setAt(i);
    const u = new URL(location.href);
    if (i === null) u.searchParams.delete("present");
    else u.searchParams.set("present", "");
    history.replaceState(null, "", u.toString().replace("present=", "present"));
  }, []);

  const goTo = (key: string) => {
    setOpened((x) => ({ ...x, [key]: true }));
    requestAnimationFrame(() => screenEl(key)?.scrollIntoView({ block: "start" }));
  };
  // A link to one screen, or a comment picked in the panel, brings its screen into view.
  const ready = ps.length > 0;
  const [placed, setPlaced] = useState(false);
  if (ready && !placed) {
    setPlaced(true);
    const i = at !== null && initial ? ps.findIndex((p) => p.key === pairOf(ps, every, initial)?.key) : -1;
    if (i > 0) setAt(i);
  }
  useEffect(() => {
    const key = initial && pairOf(ps, every, initial)?.key;
    if (!ready || !key) return;
    if (at === null) screenEl(key)?.scrollIntoView({ block: "start" });
    // Once, when the screens are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, initial]);
  const focused = ctx.data.comments.find((c) => c.id === ctx.focus)?.anchor;
  const focusKey = (focused && "stepKey" in focused && pairOf(ps, every, `${focused.flowKey}/${focused.stepKey}`)?.key) || null;
  const [seenFocus, setSeenFocus] = useState<string | null>(null);
  if (ready && ctx.focus !== seenFocus) {
    setSeenFocus(ctx.focus);
    if (focusKey) setOpened((x) => ({ ...x, [focusKey]: true }));
  }

  const options: [string, string][] = [
    ...(branch ? [["branch", branch.label] as [string, string]] : []),
    ...earlier.map((v) => [v.id, `v${v.number}`] as [string, string]),
    ...(canBaseline && !branch
      ? [["baseline", "Before this review"] as [string, string]]
      : []),
  ];
  const current = base?.kind === "version" ? base.id : (base?.kind ?? "");
  const choose = (v: string) => {
    if (v === "baseline" || v === "branch") setBase({ kind: v });
    else {
      const x = earlier.find((y) => y.id === v);
      if (x) setBase({ kind: "version", id: x.id, number: x.number });
    }
  };

  const counts = { changed: 0, new: 0, gone: 0, same: 0 };
  for (const p of ps) {
    const s = statusOf(p, results);
    if (s in counts) counts[s as keyof typeof counts]++;
  }

  if (!cur.flows.some((f) => f.steps.some((x) => x.assets.length)) && !branch && !prev && ctx.data.review.code)
    return (
      <div className="grid gap-5">
        <Bar>
          {lead}
          <div className="ml-auto">{side}</div>
        </Bar>
        <NoShots ctx={ctx} />
      </div>
    );
  if (!base)
    return (
      <div className="grid gap-4">
        {lead}
        <Empty>Nothing to compare yet.</Empty>
      </div>
    );
  // What is compared with what, in words anyone gets: before → after.
  const toolbar = (
    <Bar>
      {lead}
      {options.length > 1 && (
        <label className="flex items-center gap-2 text-sm text-muted">
          Before:
          <select value={current} onChange={(e) => choose(e.target.value)} aria-label="Compare with" className="h-8 rounded-lg border border-line bg-card px-2 font-mono text-sm text-ink">
            {options.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3 max-md:w-full max-md:justify-between md:ml-auto">
      {ps.length > 0 && (
        <>
          {tools}
          <div className="segmented max-md:hidden" role="radiogroup" aria-label="How to compare">
            {MODES.map(([k, l, icon]) => (
              <button key={k} role="radio" aria-checked={mode === k} aria-label={l} title={l} className="!px-2" onClick={() => setMode(k)}>
                {icon}
              </button>
            ))}
          </div>
        </>
      )}
      {side}
      </div>
    </Bar>
  );

  if (error)
    return (
      <div className="grid gap-4">
        {toolbar}
        <Empty tone="bad">{error}</Empty>
      </div>
    );
  if (!from)
    return (
      <div className="grid gap-4">
        {toolbar}
        <div className="h-48 animate-pulse rounded-xl bg-sunken" />
      </div>
    );
  if (!ps.length)
    return (
      <div className="grid gap-4">
        {toolbar}
        <Empty>
          {base.kind === "baseline"
            ? baseline?.closedReviews
              ? "No closed review has these screens yet."
              : "No closed reviews yet."
            : `No screenshots to compare with ${fromLabel}.`}
        </Empty>
      </div>
    );

  const portraitOf = (p: Pair) => isPortrait(p.after ?? p.before, mobileApp);
  const stepOf = (key: string) => {
    const [f, s] = key.split("/");
    const find = (x: Shots | null) => x?.flows.find((y) => y.key === f)?.steps.find((y) => y.key === s);
    return find(cur) ?? find(from);
  };
  const zonesOf = (p: Pair) => {
    const r = results[rk(p)];
    return r && !("error" in r) ? r.boxes.length : 0;
  };
  /** What changed on a screen, in one line: what the team wrote, or what the comparison read. */
  const line = (p: Pair) => {
    const r = results[rk(p)];
    const what = r && !("error" in r) ? (r.what ?? []).filter((c) => c.kind !== "look") : [];
    return stepOf(p.key)?.notes || what.slice(0, 2).map(changeText).join(", ");
  };
  /** One screen: what it says, before and now with their comments, and its code. */
  const body = (p: Pair, alone = false) => {
    const [flowKey, stepKey] = p.key.split("/");
    const step = stepOf(p.key);
    const pinsOn = (asset: Asset, zones: Box[] = []) => <Pins ctx={ctx} asset={asset} flowKey={flowKey} stepKey={stepKey} zones={zones} tool={tool} rounded={portraitOf(p) ? "rounded-[17px]" : ""} />;
    const shots = [p.before?.pathname, p.after?.pathname];
    const here = ctx.data.comments.filter((c) => c.anchor.type === "asset" && pairOf(ps, every, `${c.anchor.flowKey}/${c.anchor.stepKey}`)?.key === p.key);
    const threads = here.filter((c) => shots.includes((c.anchor as { pathname?: string }).pathname) && (c.status === "open" || c.id === ctx.focus));
    const older = here.filter((c) => c.status === "open" && !shots.includes((c.anchor as { pathname?: string }).pathname));
    return (
      <>
        {step?.notes && <p className={`mb-4 max-w-[72ch] ${alone ? "mx-auto text-center text-base" : "text-sm"}`}>{step.notes}</p>}
        {p.before && p.after ? (
          <ImageDiff
            key={rk(p)}
            mode={mode}
            design={designOf(p.key)}
            designLabel={cur.design?.label}
            before={p.before}
            after={p.after}
            pinsOn={pinsOn}
            pinBefore={base.kind !== "baseline"}
            result={results[rk(p)]}
            from={fromLabel}
            to={`v${cur.number}`}
            portrait={portraitOf(p)}
            marked={cur.diff?.screens.find((x) => x.key === p.key && x.before === p.before?.pathname)?.marked}
          />
        ) : (
          <ScreenColumns
            portrait={portraitOf(p)}
            cols={[
              p.before ? { asset: p.before, label: fromLabel, pins: base.kind !== "baseline" && pinsOn(p.before) } : { empty: p.noShot ? "No screenshot" : "This screen did not exist", label: fromLabel },
              p.after ? { asset: p.after, label: `v${cur.number}`, now: true, pins: pinsOn(p.after) } : { empty: p.noShot ? "No screenshot" : "This screen is gone", label: `v${cur.number}`, now: true },
              ...(p.after && designOf(p.key) ? [{ asset: designOf(p.key)!, label: cur.design?.label ?? "Design", design: true }] : []),
            ]}
          />
        )}
        {older.length > 0 && (
          <ul className="mt-5 grid gap-1 rounded-lg bg-warnbg px-3 py-2 text-sm" aria-label="Still open from earlier versions">
            {older.map((c) => (
              <li key={c.id}>
                <button className="text-left" onClick={() => ctx.setFocus(c.id)}>
                  <b>#{ctx.numberOf(c)}</b> {c.body} <span className="text-warn">still open since v{c.originRevisionNumber}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {threads.length > 0 && (
          <ul className="mx-auto mt-6 grid max-w-[48rem] gap-2" aria-label="Comments on this screen">
            {threads.map((c) => (
              <Item key={c.id} c={c} ctx={ctx} inline />
            ))}
          </ul>
        )}
        {!alone && <ScreenCode ctx={ctx} screen={p.key} />}
      </>
    );
  };
  const moved = ps.filter((p) => ["changed", "new", "gone"].includes(statusOf(p, results)));
  const openIn = (key: string) => ctx.data.comments.filter((c) => c.status === "open" && "stepKey" in c.anchor && pairOf(ps, every, `${c.anchor.flowKey}/${c.anchor.stepKey}`)?.key === key).length;
  // Screens grouped by flow, in the order they were walked.
  const groups: { key: string; flow: string; items: Pair[] }[] = [];
  for (const p of ps) {
    const fk = p.key.split("/")[0];
    const g = groups.find((x) => x.key === fk);
    if (g) g.items.push(p);
    else groups.push({ key: fk, flow: p.flow, items: [p] });
  }
  // The description of the concept is in the header, and the note of a round next to its number.
  const text = ctx.data.versions.length > 1 || cur.summary?.trim() === ctx.data.review.purpose?.trim() ? undefined : cur.summary?.trim();
  const shown = all || moved.length <= MANY ? moved : moved.slice(0, FIRST);
  const seen = ps.filter(isViewed).length;

  if (at !== null)
    return (
      <Present
        ctx={ctx}
        ps={ps}
        at={Math.min(at, ps.length)}
        go={present}
        tools={tools}
        badge={(p) => <ChangeBadge status={statusOf(p, results)} zones={zonesOf(p)} className="shrink-0" />}
        body={(p) => body(p, true)}
        isViewed={isViewed}
        onSeen={(p) => setViewed(p.key, rk(p))}
        flows={groups.length > 1}
      />
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {toolbar}
      <section className="box px-5 py-4" aria-labelledby="d-what" data-testid="what-changes">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <h2 id="d-what" className="text-lg font-semibold">
            What changes
          </h2>
          <span className="flex flex-wrap items-center gap-4 text-sm">
            {counts.changed > 0 && <Count status="changed" n={counts.changed} label="changed" />}
            {counts.new > 0 && <Count status="new" n={counts.new} label="new" />}
            {counts.gone > 0 && <Count status="gone" n={counts.gone} label="removed" />}
            {counts.same > 0 && <Count status="same" n={counts.same} label="unchanged" />}
          </span>
          <button className="btn btn-strong max-sm:min-h-11 max-sm:w-full sm:ml-auto" onClick={() => present(Math.max(0, ps.findIndex((p) => !isViewed(p))))} data-testid="present">
            <Play size={14} weight="fill" aria-hidden />
            {seen === 0 ? "One by one" : seen < ps.length ? `Continue, ${ps.length - seen} left` : "See again"}
          </button>
        </div>
        {text && <Text>{text}</Text>}
        {moved.length > 0 && (
          <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-x-3 gap-y-4">
            {shown.map((p) => (
              <li key={p.key} className="min-w-0">
                <button onClick={() => goTo(p.key)} className="group block w-full text-left" title={line(p) || undefined}>
                  <span className={`relative flex items-center justify-center gap-1.5 rounded-lg bg-sunken px-2 py-3 transition-colors group-hover:bg-neutral ${isViewed(p) ? "opacity-55" : ""}`}>
                    <Mini asset={p.before} portrait={portraitOf(p)} faded={!!p.after} />
                    <ArrowRight size={13} className="shrink-0 text-muted" aria-hidden />
                    <Mini asset={p.after} portrait={portraitOf(p)} />
                    <span className="absolute left-1.5 top-1.5">{isViewed(p) ? <Seen /> : <ChangeBadge status={statusOf(p, results)} zones={zonesOf(p)} />}</span>
                  </span>
                  <span className="mt-1.5 line-clamp-2 text-sm font-medium leading-snug group-hover:text-accent-ink">{p.step}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {moved.length > MANY && (
          <button className="mt-3 text-sm font-medium text-accent-ink hover:underline" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Show fewer" : `Show all ${moved.length}`}
          </button>
        )}
        <Missing ctx={ctx} />
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Screens, in flow order" className="hidden content-start gap-4 self-start xl:sticky xl:top-[8.5rem] xl:grid xl:max-h-[calc(100dvh-9.5rem)] xl:overflow-y-auto">
          {groups.map((g) => (
            <div key={g.key}>
              {groups.length > 1 && <p className="mb-1 px-2 text-xs font-semibold text-muted">{g.flow}</p>}
              <ol>
                {g.items.map((p) => {
                  const st = statusOf(p, results);
                  const n = openIn(p.key);
                  return (
                    <li key={p.key}>
                      <button onClick={() => goTo(p.key)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm leading-snug hover:bg-ink/5">
                        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${st in DOT ? DOT[st as keyof typeof DOT] : "bg-neutral"}`} />
                        <span className={`min-w-0 flex-1 ${st === "same" || isViewed(p) ? "text-muted" : "text-ink"}`}>{p.step}</span>
                        {n > 0 && (
                          <span className="count !bg-accent !text-on-accent" aria-label={`${n} open comments`}>
                            {n}
                          </span>
                        )}
                        {isViewed(p) && <Check size={14} className="shrink-0 text-ok" aria-label="Viewed" />}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </nav>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          {ps.map((p) => {
            const st = statusOf(p, results);
            const open = opened[p.key] ?? (st !== "same" && !isViewed(p));
            return (
              <section key={p.key} data-screen={p.key} aria-label={`${p.flow}, ${p.step}`} className="min-w-0 scroll-mt-[8.5rem] rounded-xl border border-line bg-card">
                <header className="flex items-center gap-3 px-4 py-3">
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-expanded={open} onClick={() => setOpened((x) => ({ ...x, [p.key]: !open }))}>
                    <CaretRight size={14} aria-hidden className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
                    <ChangeBadge status={st} zones={zonesOf(p)} className="shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-base font-semibold">{p.step}</span>
                      {groups.length > 1 && <span className="block truncate text-xs text-muted">{p.flow}</span>}
                    </span>
                  </button>
                  <label className="flex min-h-9 shrink-0 cursor-pointer items-center gap-2 text-sm text-muted">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--accent)]"
                      checked={isViewed(p)}
                      onChange={(e) => {
                        setViewed(p.key, e.target.checked ? rk(p) : null);
                        setOpened((x) => ({ ...x, [p.key]: !e.target.checked }));
                      }}
                    />
                    Viewed
                  </label>
                </header>
                {open && (
                  <div className="border-t border-line px-4 pb-6 pt-4">
                    {body(p)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** More screens than this and the summary shows the first two rows. */
const MANY = 18, FIRST = 16;

const Seen = () => (
  <span className="grid h-6 w-6 place-items-center rounded-full bg-ok text-on-accent" title="Viewed">
    <Check size={13} weight="bold" aria-label="Viewed" />
  </span>
);

/** Half of a before → now pair in the summary. */
function Mini({ asset, portrait, faded }: { asset?: Asset; portrait: boolean; faded?: boolean }) {
  const size = portrait ? "h-36 w-[4.2rem]" : "h-24 w-28";
  if (!asset) return <span aria-hidden className={`rounded-md border border-dashed border-field ${size}`} />;
  return (
    <Frame portrait={portrait} mini className={`shrink-0 ${faded ? "opacity-70" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={fileUrl(asset.pathname)} alt="" loading="lazy" className={`block object-cover object-top ${size}`} />
    </Frame>
  );
}

/** The summary, folded when it is long: the screens are what matters. */
function Text({ children }: { children: string }) {
  const [open, setOpen] = useState(false);
  const long = children.length > 260 || children.split("\n").length > 3;
  return (
    <div className="mt-2 max-w-[80ch]">
      <p className={`whitespace-pre-wrap text-base leading-relaxed ${open || !long ? "" : "line-clamp-3"}`}>{children}</p>
      {long && (
        <button className="mt-0.5 text-sm font-medium text-accent-ink hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

/**
 * One screen at a time over the whole window, with the arrow keys. Moving on ticks the
 * screen as viewed; after the last one, the verdict.
 */
function Present({
  ctx,
  ps,
  at,
  go,
  tools,
  badge,
  body,
  isViewed,
  onSeen,
  flows,
}: {
  ctx: Ctx;
  ps: Pair[];
  at: number;
  go: (i: number | null) => void;
  tools: React.ReactNode;
  badge: (p: Pair) => React.ReactNode;
  body: (p: Pair) => React.ReactNode;
  isViewed: (p: Pair) => boolean;
  onSeen: (p: Pair) => void;
  flows: boolean;
}) {
  const p = ps[at] as Pair | undefined;
  const scroller = useRef<HTMLDivElement>(null);
  const next = () => {
    if (!p) return;
    onSeen(p);
    go(at + 1);
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      const t = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector("dialog[open]")) return;
      if (e.key === "ArrowRight" || e.key === "j") next();
      else if ((e.key === "ArrowLeft" || e.key === "k") && at > 0) go(at - 1);
      else if (e.key === "Escape") go(null);
      else return;
      e.preventDefault();
    };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", on);
      document.body.style.overflow = was;
    };
  }, []);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    // The next screen, ready before it is asked for.
    for (const x of ps.slice(at + 1, at + 3)) for (const a of [x.before, x.after]) if (a) new Image().src = fileUrl(a.pathname);
  }, [at, ps]);
  const open = ctx.data.comments.filter((c) => c.status === "open").length;
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-paper" role="region" aria-label="Screens, one by one" data-testid="presenting">
      <header className="flex items-center gap-3 border-b border-line bg-card px-4 py-2.5">
        {p && badge(p)}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{p ? p.step : ctx.data.review.title}</h2>
          {p && flows && <p className="truncate text-xs text-muted">{p.flow}</p>}
        </div>
        <div className="max-sm:hidden">{p && tools}</div>
        <button className="btn btn-quiet !px-2" onClick={() => go(null)} aria-label="Close" title="Close (Esc)">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {p ? (
          <div className="mx-auto max-w-[80rem]" key={p.key} data-screen={p.key}>
            {body(p)}
          </div>
        ) : (
          <div className="mx-auto grid max-w-md justify-items-center gap-5 pt-[14vh] text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-okbg text-ok">
              <Check size={28} weight="bold" aria-hidden />
            </span>
            <p className="text-xl font-semibold">
              {ps.length === 1 ? "That was the only screen" : `You have seen all ${ps.length} screens`}
              {open > 0 && <span className="mt-1 block text-base font-normal text-muted">{open === 1 ? "1 open comment" : `${open} open comments`}</span>}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {ctx.finish ? (
                ctx.finish.verdict ? (
                  <>
                    <button className="btn min-h-10" onClick={() => ctx.finish!.open("changes")}>
                      Request changes
                    </button>
                    <button className="btn btn-primary min-h-10" onClick={() => ctx.finish!.open("approve")}>
                      <Check size={16} weight="bold" aria-hidden /> Approve
                    </button>
                  </>
                ) : (
                  <button className="btn btn-primary min-h-10" onClick={() => ctx.finish!.open("finish")}>
                    Finish review
                  </button>
                )
              ) : (
                <button className="btn btn-primary min-h-10" onClick={() => go(null)}>
                  Back to the review
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <footer className="flex items-center gap-3 border-t border-line bg-card px-4 py-2.5">
        <button className="btn min-h-10" disabled={at === 0} onClick={() => go(at - 1)} aria-label="Previous screen">
          <ArrowLeft size={16} aria-hidden /> <span className="max-sm:sr-only">Previous</span>
        </button>
        <ol className="flex min-w-0 flex-1 items-center justify-center gap-1" aria-label="Screens">
          {ps.map((x, i) => (
            <li key={x.key} className="min-w-0 max-w-10 flex-1">
              <button className="group block w-full py-3" onClick={() => go(i)} aria-label={`${i + 1}. ${x.step}`} aria-current={i === at ? "step" : undefined} title={x.step}>
                <span className={`block rounded-full transition-[height,background-color] ${i === at ? "h-2 bg-ink" : isViewed(x) ? "h-1 bg-ok group-hover:h-2" : "h-1 bg-line group-hover:h-2"}`} />
              </button>
            </li>
          ))}
        </ol>
        <span className="tabular text-sm text-muted max-sm:hidden">
          {Math.min(at + 1, ps.length)} of {ps.length}
        </span>
        <button className="btn btn-strong min-h-10" disabled={!p} onClick={next}>
          {at >= ps.length - 1 ? "Done" : "Next"} <ArrowRight size={16} aria-hidden />
        </button>
      </footer>
    </div>
  );
}

const screenEl = (key: string) => document.querySelector(`[data-screen="${CSS.escape(key)}"]`);

/** Screens this person already looked at. A new screenshot clears the tick by itself. */
function useViewed(reviewId: string) {
  const store = `vz-viewed-${reviewId}`;
  const [v, set] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(store) ?? "{}");
    } catch {
      return {};
    }
  });
  const put = (key: string, val: string | null) => {
    const next = { ...v };
    if (val) next[key] = val;
    else delete next[key];
    set(next);
    try {
      localStorage.setItem(store, JSON.stringify(next));
    } catch {}
  };
  return [v, put] as const;
}

/** The row that stays in sight while the screens scroll. */
export function Bar({ children }: { children: React.ReactNode }) {
  return <div className="z-20 -mx-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-paper px-4 py-3 md:sticky md:top-14">{children}</div>;
}

const DOT = {
  changed: "bg-accent",
  new: "bg-ok",
  gone: "bg-bad",
  same: "border border-muted",
};

function Count({
  status,
  n,
  label,
}: {
  status: "changed" | "new" | "gone" | "same";
  n: number;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${DOT[status]}`} />
      <span className="font-medium tabular-nums">{n}</span>
      <span className="text-muted">{label}</span>
    </span>
  );
}

function Empty({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "bad";
}) {
  return (
    <p
      className={`rounded-xl border border-dashed border-line px-6 py-10 text-center ${tone ? "text-bad" : "text-muted"}`}
    >
      {children}
    </p>
  );
}

/** Image sized to its shape: phones by height (they fit the screen), windows by width. */
const imgCls = (portrait: boolean) =>
  portrait
    ? "min-h-[280px] min-w-[140px] block h-auto max-h-[max(480px,calc(100dvh-17rem))] w-auto max-w-full"
    : "block h-auto w-full";

/** A phone takes its final size before the image arrives: nothing jumps while it loads. */
const imgSize = (portrait: boolean, a: Asset): React.CSSProperties | undefined =>
  portrait && a.width && a.height ? { width: `calc(max(480px, 100dvh - 17rem) * ${(a.width / a.height).toFixed(4)})`, aspectRatio: `${a.width} / ${a.height}` } : undefined;

function Zones({ boxes, cls = "", ghost }: { boxes: Box[]; cls?: string; ghost?: boolean }) {
  return boxes.map((b, i) => (
    <span
      key={i}
      aria-hidden
      className={`absolute rounded-md border-2 border-accent ${ghost ? "border-dashed bg-accent/5" : "bg-accent/10"} ${cls}`}
      style={
        {
          left: `${b.x * 100}%`,
          top: `${b.y * 100}%`,
          width: `${b.w * 100}%`,
          height: `${b.h * 100}%`,
          "--at": b.y,
        } as React.CSSProperties
      }
    >
      <span className="absolute bottom-full left-[-2px] mb-0.5 flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-accent px-1 text-xs font-bold text-on-accent">
        {i + 1}
      </span>
    </span>
  ));
}

type Against = "before" | "design" | "all";

/** Before ↔ now, now ↔ design, or the three of them. */
function AgainstPicker({ value, onChange, from, design }: { value: Against; onChange: (a: Against) => void; from: string; design: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Compare with">
      {(
        [
          ["before", `${from} ↔ Now`],
          ["design", `Now ↔ ${design}`],
          ["all", "All three"],
        ] as const
      ).map(([k, l]) => (
        <button key={k} role="radio" aria-checked={value === k} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

type Col = { asset?: Asset; empty?: string; label: string; now?: boolean; design?: boolean; zones?: Box[]; pins?: React.ReactNode };

/**
 * Screens side by side, the same height, each with its label: before, now, design. On a
 * small window there is room for one, and a switch.
 */
function ScreenColumns({ cols, portrait }: { cols: Col[]; portrait: boolean }) {
  const three = cols.length > 2;
  const [one, setOne] = useState(() => Math.max(0, cols.findIndex((c) => c.now && c.asset)));
  const at = Math.min(one, cols.length - 1);
  return (
    <>
      <div className="segmented mb-4 flex sm:hidden" role="radiogroup" aria-label="Screen shown">
        {cols.map((c, i) => (
          <button key={i} role="radio" aria-checked={i === at} onClick={() => setOne(i)} className="flex-1 justify-center">
            {c.now ? "Now" : c.design ? c.label : "Before"}
          </button>
        ))}
      </div>
      <div className={portrait ? `grid items-start justify-center gap-4 lg:gap-12 ${three ? "sm:grid-cols-[repeat(3,minmax(0,auto))]" : "sm:grid-cols-[repeat(2,minmax(0,auto))]"}` : `grid gap-4 ${three ? "xl:grid-cols-3" : "sm:grid-cols-2"}`}>
        {cols.map((c, i) => (
          <figure key={i} className={`flex min-w-0 flex-col gap-2 ${portrait ? "items-center" : ""} ${i === at ? "" : "max-sm:hidden"}`}>
            <figcaption className="flex items-center gap-2 text-sm font-semibold">
              {!c.design && (c.now ? "Now" : "Before")}
              <span className={`chip font-mono ${c.now ? "bg-accent-soft text-ink" : c.design ? "bg-[#fbefff] text-[#8250df] dark:bg-[#271b34] dark:text-[#ab7df8]" : "bg-sunken text-ink"}`}>{c.label}</span>
            </figcaption>
            {c.asset ? (
              <Frame portrait={portrait} clip={false} className="max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(c.asset.pathname)} alt={`Screenshot: ${c.label}`} width={c.asset.width} height={c.asset.height} style={imgSize(portrait, c.asset)} className={`${imgCls(portrait)} ${portrait ? "rounded-[17px]" : ""}`} />
                {c.zones && <Zones boxes={c.zones} ghost />}
                {c.pins}
              </Frame>
            ) : (
              <p className={`grid place-items-center border border-dashed border-field px-6 text-center text-sm text-muted ${portrait ? "aspect-[9/19] h-[max(480px,calc(100dvh-17rem))] max-w-full rounded-[22px] max-sm:h-80" : "min-h-48 w-full rounded-xl"}`}>{c.empty}</p>
            )}
          </figure>
        ))}
      </div>
    </>
  );
}

type Mode = "side" | "zones" | "slider" | "overlay" | "scan";
const MODES: [Mode, string, React.ReactNode][] = [
  ["side", "Side by side", <Columns key="c" size={16} aria-hidden />],
  ["zones", "Zones", <SelectionAll key="z" size={16} aria-hidden />],
  ["slider", "Slider", <ArrowsLeftRight key="s" size={16} aria-hidden />],
  ["overlay", "Overlay", <StackSimple key="o" size={16} aria-hidden />],
  ["scan", "Scan", <Scan key="n" size={16} aria-hidden />],
];

function Tag({ children, now }: { children: React.ReactNode; now?: boolean }) {
  return (
    <span
      className={`chip font-mono text-ink ${now ? "bg-accent-soft" : "bg-sunken"}`}
    >
      {children}
    </span>
  );
}

function ImageDiff({
  mode,
  before,
  after,
  result,
  from,
  to,
  portrait,
  marked,
  design,
  designLabel = "Design",
  pinsOn,
  pinBefore,
}: {
  mode: Mode;
  before: Asset;
  after: Asset;
  /** What it should look like: shown next to "now", never compared pixel by pixel. */
  design?: Asset;
  designLabel?: string;
  result?: Result;
  from: string;
  to: string;
  portrait: boolean;
  marked?: string;
  /** Comment layer for one of the screenshots. */
  pinsOn: (asset: Asset, zones?: Box[]) => React.ReactNode;
  /** The "before" shot belongs to this review, so it can be commented on too. */
  pinBefore: boolean;
}) {
  const round = portrait ? "rounded-[17px]" : "";
  const [cut, setCut] = useState(50);
  const [opacity, setOpacity] = useState(50);
  const [blend, setBlend] = useState(false);
  const [against, setAgainst] = useState<Against>(design ? "all" : "before");
  const boxes = result && !("error" in result) ? result.boxes : [];
  const what = result && !("error" in result) ? (result.what ?? []) : [];
  const note =
    result && !("error" in result)
      ? result.note
      : result && "error" in result
        ? result.error
        : undefined;
  const img = imgCls(portrait);
  const stage = portrait
    ? "flex flex-col items-center gap-3"
    : "flex max-w-5xl flex-col gap-3";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 empty:hidden">
        {design && mode === "side" && <AgainstPicker value={against} onChange={setAgainst} from={from} design={designLabel} />}
        {note && <span className="text-xs text-muted">{note}</span>}
        {marked && (
          <a
            href={fileUrl(marked)}
            download
            className="btn btn-sm btn-quiet ml-auto"
            title="Before and after with the changes marked (PNG)"
          >
            <DownloadSimple size={16} aria-hidden />
            <span className="max-sm:sr-only">PNG</span>
          </a>
        )}
      </div>

      {what.length > 0 && (
        <ol className="mb-4 flex flex-wrap gap-x-5 gap-y-1.5 text-sm" aria-label="What changed">
          {what.map((c, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <span className="flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-accent px-1 text-xs font-bold text-on-accent">{i + 1}</span>
              <span className={c.kind === "look" ? "text-muted" : "text-ink"}>{changeText(c)}</span>
            </li>
          ))}
        </ol>
      )}
      {mode === "side" && (
        <ScreenColumns
          portrait={portrait}
          cols={[
            ...(against !== "design" ? [{ asset: before, label: from, zones: boxes, pins: pinBefore && pinsOn(before) }] : []),
            { asset: after, label: to, now: true, pins: pinsOn(after, boxes) },
            ...(design && against !== "before" ? [{ asset: design, label: designLabel, design: true }] : []),
          ]}
        />
      )}
      {mode === "zones" && (
        <div className={stage}>
          <Frame portrait={portrait} clip={false}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(after.pathname)} alt={`Screenshot of ${to} with the changed zones marked`} style={imgSize(portrait, after)} className={`${img} ${round}`} />
            {pinsOn(after, boxes)}
          </Frame>
        </div>
      )}
      {mode === "scan" && (
        <div className={stage}>
          <Frame portrait={portrait} className="scanner-run">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl(before.pathname)}
              alt={`Screenshot of ${from}`}
              className={img}
            />
            <div className="scanner-now absolute inset-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fileUrl(after.pathname)}
                alt={`Screenshot of ${to}`}
                className="block h-full w-full object-cover object-top"
              />
              <Zones boxes={boxes} cls="scanner-zone" />
            </div>
            <span
              aria-hidden
              className="scanner-beam absolute inset-x-0 h-0.5 bg-accent shadow-[0_0_14px_3px_var(--accent)]"
            />
          </Frame>
        </div>
      )}
      {mode === "overlay" && (
        <div className={stage}>
          <Frame portrait={portrait}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl(before.pathname)}
              alt={`Screenshot of ${from}`}
              className={img}
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl(after.pathname)}
              alt={`Screenshot of ${to} on top`}
              className="absolute inset-0 block h-full w-full object-cover object-top"
              style={
                blend
                  ? { mixBlendMode: "difference" }
                  : { opacity: opacity / 100 }
              }
            />
          </Frame>
          <div className="flex w-full max-w-md items-center gap-3 text-sm">
            <Tag>{from}</Tag>
            <input
              type="range"
              min={0}
              max={100}
              value={opacity}
              disabled={blend}
              onChange={(e) => setOpacity(+e.target.value)}
              className="flex-1 accent-[var(--accent)] disabled:opacity-40"
              aria-label={`Opacity of ${to} over ${from}`}
            />
            <Tag now>{to}</Tag>
            <label
              className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-muted"
              title="Black = identical"
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--accent)]"
                checked={blend}
                onChange={(e) => setBlend(e.target.checked)}
              />
              Diff
            </label>
          </div>
        </div>
      )}
      {mode === "slider" && (
        <div className={stage}>
          <Frame portrait={portrait}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl(after.pathname)}
              alt={`Screenshot of ${to}`}
              className={img}
            />
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fileUrl(before.pathname)}
                alt=""
                className="block h-full w-full bg-white object-cover object-top"
              />
            </div>
            <div
              aria-hidden
              className="absolute inset-y-0 w-0.5 bg-accent"
              style={{ left: `${cut}%` }}
            />
          </Frame>
          <div className="flex w-full max-w-md items-center gap-3">
            <Tag>{from}</Tag>
            <input
              type="range"
              min={0}
              max={100}
              value={cut}
              onChange={(e) => setCut(+e.target.value)}
              className="flex-1 accent-[var(--accent)]"
              aria-label={`Slide to compare ${from} (left) with ${to} (right)`}
            />
            <Tag now>{to}</Tag>
          </div>
        </div>
      )}
    </div>
  );
}
