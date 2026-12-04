"use client";
import { ArrowsLeftRight, CaretLeft, CaretRight, Columns, DownloadSimple, Scan, SelectionAll, StackSimple } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { api, fileUrl } from "@/lib/client";
import type { Asset, Revision } from "@/lib/model";
import { isPortrait, rk, serverResults, statusOf, useComparisons, useStablePairs, type Box, type Pair, type Result, type Shots } from "./compare";
import Pins from "./Pins";
import { ChangeBadge, Frame, Thumb } from "./Shot";
import type { Ctx } from "./types";

/** What the current version is compared with. */
type Base = { kind: "version"; id: string; number: number } | { kind: "baseline" } | { kind: "branch" };
type BaselineData = { baseline: Shots; reviews: number; closedReviews: number };

/**
 * Changes: every screen at a glance (a strip with a badge per screen), and the selected
 * one before and after, big. Phones are shown as phones, side by side.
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
}: {
  ctx: Ctx;
  prev: Revision | null;
  cur: Revision;
  versions: { id: string; number: number }[];
  reviewId: string;
  canBaseline: boolean;
  mobileApp: boolean;
  initial?: string | null;
}) {
  const earlier = versions.filter((v) => v.number < cur.number).sort((a, b) => b.number - a.number);
  const branch = cur.base?.flows.length ? cur.base : null;
  const [base, setBase] = useState<Base | null>(branch ? { kind: "branch" } : prev ? { kind: "version", id: prev.id, number: prev.number } : canBaseline ? { kind: "baseline" } : null);
  const [loaded, setLoaded] = useState<Record<string, Revision>>(prev ? { [prev.id]: prev } : {});
  const [baseline, setBaseline] = useState<BaselineData | null>(null);
  const [error, setError] = useState("");

  const baseId = base?.kind === "version" ? base.id : null;
  const needBaseline = base?.kind === "baseline";
  useEffect(() => {
    let alive = true;
    if (baseId && !loaded[baseId])
      api<{ revision: Revision }>(`/api/revisions/${baseId}`)
        .then((r) => alive && setLoaded((x) => ({ ...x, [baseId]: r.revision })))
        .catch((e) => alive && setError(e.message));
    if (needBaseline && !baseline)
      api<BaselineData>(`/api/reviews/${reviewId}/baseline?revision=${cur.id}`)
        .then((r) => alive && setBaseline(r))
        .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [baseId, needBaseline, loaded, baseline, reviewId, cur.id]);

  const from: Shots | null = base?.kind === "branch" ? branch : base?.kind === "baseline" ? (baseline?.baseline ?? null) : baseId ? (loaded[baseId] ?? null) : null;
  const fromLabel = base?.kind === "branch" ? branch!.label : base?.kind === "baseline" ? "Before" : base ? `v${base.number}` : "";
  const ps = useStablePairs(from, cur, base?.kind !== "baseline");
  const known = useMemo(() => serverResults(cur), [cur]);
  const results = useComparisons(ps, known);
  const [picked, setPicked] = useState<string | null>(initial ?? null);

  // Default selection: the first screen that changed (or the first one).
  const firstChanged = ps.find((p) => ["changed", "new", "gone"].includes(statusOf(p, results)));
  const sel = ps.find((p) => p.key === picked) ?? firstChanged ?? ps[0];
  const idx = sel ? ps.indexOf(sel) : -1;

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const next = ps[idx + (e.key === "ArrowRight" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        setPicked(next.key);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [ps, idx]);

  const options: [string, string][] = [
    ...(branch ? [["branch", branch.label] as [string, string]] : []),
    ...earlier.map((v) => [v.id, `v${v.number}`] as [string, string]),
    ...(canBaseline && !branch ? [["baseline", "Before this review"] as [string, string]] : []),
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

  if (!base) return <Empty>Nothing to compare yet.</Empty>;
  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      {options.length > 1 ? (
        <div className="segmented max-w-full overflow-x-auto" role="radiogroup" aria-label="Compare with">
          {options.map(([v, l]) => (
            <button key={v} role="radio" aria-checked={current === v} onClick={() => choose(v)}>
              {l}
            </button>
          ))}
        </div>
      ) : null}
      {options.length <= 1 && (
        <span className="inline-flex items-center gap-2 text-sm text-muted" aria-label={`${fromLabel} compared with v${cur.number}`}>
          <span className="chip bg-sunken font-mono text-ink">{fromLabel}</span>
          <ArrowsLeftRight size={14} aria-hidden />
          <span className="chip bg-accent-soft font-mono text-ink">v{cur.number}</span>
        </span>
      )}
      {ps.length > 0 && (
        <span className="ml-auto flex flex-wrap items-center gap-4 text-sm" aria-label="Summary">
          {counts.changed > 0 && <Count status="changed" n={counts.changed} label="changed" />}
          {counts.new > 0 && <Count status="new" n={counts.new} label="new" />}
          {counts.gone > 0 && <Count status="gone" n={counts.gone} label="removed" />}
          {counts.same > 0 && <Count status="same" n={counts.same} label="same" />}
        </span>
      )}
    </div>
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
        <Empty>{base.kind === "baseline" ? (baseline?.closedReviews ? "No closed review has these screens yet." : "No closed reviews yet.") : `No screenshots to compare with ${fromLabel}.`}</Empty>
      </div>
    );

  const portraitOf = (p: Pair) => isPortrait(p.after ?? p.before, mobileApp);
  const result = sel ? results[rk(sel)] : undefined;

  return (
    <div className="grid gap-5">
      {toolbar}
      <div className="grid min-w-0 gap-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <ol
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 pt-2 lg:sticky lg:top-[4.5rem] lg:mx-0 lg:max-h-[calc(100dvh-6rem)] lg:w-[200px] lg:flex-wrap lg:content-start lg:self-start lg:overflow-y-auto lg:overflow-x-visible lg:pb-1"
          aria-label="Screens"
        >
          {ps.map((p) => {
            const s = statusOf(p, results);
            const r = results[rk(p)];
            const active = p === sel;
            return (
              <li key={p.key} className="shrink-0">
                <button
                  onClick={() => setPicked(p.key)}
                  aria-current={active ? "true" : undefined}
                  aria-label={`${p.step}: ${s}`}
                  title={p.step}
                  className={`relative block rounded-[26px] p-1.5 transition ${active ? "bg-accent-soft ring-2 ring-accent" : "hover:bg-ink/5"} ${s === "same" && !active ? "opacity-50 hover:opacity-100" : ""}`}
                >
                  <Thumb asset={p.after ?? p.before} portrait={portraitOf(p)} />
                  <ChangeBadge status={s} zones={r && !("error" in r) ? r.boxes.length : 0} className="absolute -right-0.5 -top-0.5" />
                </button>
              </li>
            );
          })}
        </ol>

        {sel && (
          <section aria-label={`${sel.flow}, ${sel.step}`} className="min-w-0">
            <div className="mb-3 flex items-center gap-2">
              <button className="btn btn-sm btn-quiet px-2" onClick={() => idx > 0 && setPicked(ps[idx - 1].key)} disabled={idx <= 0} aria-label="Previous screen">
                <CaretLeft size={16} />
              </button>
              <span className="text-sm tabular-nums text-muted">
                {idx + 1}/{ps.length}
              </span>
              <button className="btn btn-sm btn-quiet px-2" onClick={() => idx < ps.length - 1 && setPicked(ps[idx + 1].key)} disabled={idx >= ps.length - 1} aria-label="Next screen">
                <CaretRight size={16} />
              </button>
              <h3 className="min-w-0 truncate font-medium">{sel.step}</h3>
            </div>
            {sel.before && sel.after ? (
              <ImageDiff
                key={rk(sel)}
                ctx={ctx}
                pair={sel}
                before={sel.before}
                after={sel.after}
                result={result}
                from={fromLabel}
                to={`v${cur.number}`}
                portrait={portraitOf(sel)}
                marked={cur.diff?.screens.find((x) => x.key === sel.key && x.before === sel.before?.pathname)?.marked}
              />
            ) : (
              <Single
                asset={(sel.after ?? sel.before)!}
                label={sel.after ? (base.kind === "version" ? `New in v${cur.number}` : `Not in ${fromLabel}`) : `Gone in v${cur.number}`}
                portrait={portraitOf(sel)}
              />
            )}
          </section>
        )}
      </div>
    </div>
  );
}

const DOT = {
  changed: "bg-accent",
  new: "bg-ok",
  gone: "bg-bad",
  same: "border border-muted",
};

function Count({ status, n, label }: { status: "changed" | "new" | "gone" | "same"; n: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${DOT[status]}`} />
      <span className="font-medium tabular-nums">{n}</span>
      <span className="text-muted">{label}</span>
    </span>
  );
}

function Empty({ children, tone }: { children: React.ReactNode; tone?: "bad" }) {
  return <p className={`rounded-xl border border-dashed border-line px-6 py-10 text-center ${tone ? "text-bad" : "text-muted"}`}>{children}</p>;
}

/** Image sized to its shape: phones by height (they fit the screen), windows by width. */
const imgCls = (portrait: boolean) => (portrait ? "block h-auto max-h-[calc(100dvh-12rem)] w-auto max-w-full" : "block h-auto w-full");

function Single({ asset, label, portrait }: { asset: Asset; label: string; portrait: boolean }) {
  return (
    <figure className={`flex flex-col gap-2 ${portrait ? "items-center" : "max-w-5xl"}`}>
      <figcaption className="chip bg-sunken text-ink">{label}</figcaption>
      <Frame portrait={portrait}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fileUrl(asset.pathname)} alt={label} className={imgCls(portrait)} />
      </Frame>
    </figure>
  );
}

function Zones({ boxes, cls = "" }: { boxes: Box[]; cls?: string }) {
  return boxes.map((b, i) => (
    <span
      key={i}
      aria-hidden
      className={`absolute rounded-md border-2 border-accent bg-accent/10 ${cls}`}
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
      <span className="absolute -left-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-accent px-1 text-[11px] font-bold text-on-accent">{i + 1}</span>
    </span>
  ));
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
  return <span className={`chip font-mono text-ink ${now ? "bg-accent-soft" : "bg-sunken"}`}>{children}</span>;
}

function ImageDiff({
  ctx,
  pair,
  before,
  after,
  result,
  from,
  to,
  portrait,
  marked,
}: {
  ctx: Ctx;
  pair: Pair;
  before: Asset;
  after: Asset;
  result?: Result;
  from: string;
  to: string;
  portrait: boolean;
  marked?: string;
}) {
  const [flowKey, stepKey] = pair.key.split("/");
  const round = portrait ? "rounded-[17px]" : "";
  const [mode, setMode] = useState<Mode>(portrait ? "side" : "zones");
  const [cut, setCut] = useState(50);
  const [opacity, setOpacity] = useState(50);
  const [blend, setBlend] = useState(false);
  const [run, setRun] = useState(0); // bumps to replay the scanner
  const boxes = result && !("error" in result) ? result.boxes : [];
  const note = result && !("error" in result) ? result.note : result && "error" in result ? result.error : undefined;
  const img = imgCls(portrait);
  const stage = portrait ? "flex flex-col items-center gap-3" : "flex max-w-5xl flex-col gap-3";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="segmented max-w-full overflow-x-auto" role="tablist" aria-label="How to compare">
          {MODES.map(([k, l, icon]) => (
            <button
              key={k}
              role="tab"
              aria-selected={mode === k}
              title={l}
              onClick={() => {
                setMode(k);
                if (k === "scan") setRun((n) => n + 1);
              }}
            >
              {icon}
              <span className="max-sm:sr-only">{l}</span>
            </button>
          ))}
        </div>
        {note && <span className="text-xs text-muted">{note}</span>}
        {marked && (
          <a href={fileUrl(marked)} download className="btn btn-sm btn-quiet ml-auto" title="Before and after with the changes marked (PNG)">
            <DownloadSimple size={16} aria-hidden />
            <span className="max-sm:sr-only">PNG</span>
          </a>
        )}
      </div>

      {mode === "side" && (
        <div className={portrait ? "flex flex-wrap items-start justify-center gap-6 lg:gap-10" : "grid gap-4 lg:grid-cols-2"}>
          {[before, after].map((x, i) => (
            <figure key={x.id} className={`flex flex-col gap-2 ${portrait ? "items-center" : ""}`}>
              <figcaption>
                <Tag now={i === 1}>{i ? to : from}</Tag>
              </figcaption>
              <Frame portrait={portrait} clip={i === 0}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(x.pathname)} alt={`Screenshot of ${i ? to : from}`} className={`${img} ${i ? round : ""}`} />
                {i === 1 && <Pins ctx={ctx} asset={after} flowKey={flowKey} stepKey={stepKey} zones={boxes} rounded={round} />}
              </Frame>
            </figure>
          ))}
        </div>
      )}
      {mode === "zones" && (
        <div className={stage}>
          <Frame portrait={portrait} clip={false}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(after.pathname)} alt={`Screenshot of ${to} with the changed zones marked`} className={`${img} ${round}`} />
            <Pins ctx={ctx} asset={after} flowKey={flowKey} stepKey={stepKey} zones={boxes} rounded={round} />
          </Frame>
        </div>
      )}
      {mode === "scan" && (
        <div className={stage}>
          {/* Keyed by run: changing it restarts the CSS animation (see .scanner-run in globals.css). */}
          <Frame portrait={portrait} key={run} className="scanner-run">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(before.pathname)} alt={`Screenshot of ${from}`} className={img} />
            <div className="scanner-now absolute inset-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileUrl(after.pathname)} alt={`Screenshot of ${to}`} className="block h-full w-full object-cover object-top" />
              <Zones boxes={boxes} cls="scanner-zone" />
            </div>
            <span aria-hidden className="scanner-beam absolute inset-x-0 h-0.5 bg-accent shadow-[0_0_14px_3px_var(--accent)]" />
          </Frame>
        </div>
      )}
      {mode === "overlay" && (
        <div className={stage}>
          <Frame portrait={portrait}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(before.pathname)} alt={`Screenshot of ${from}`} className={img} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl(after.pathname)}
              alt={`Screenshot of ${to} on top`}
              className="absolute inset-0 block h-full w-full object-cover object-top"
              style={blend ? { mixBlendMode: "difference" } : { opacity: opacity / 100 }}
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
            <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-muted" title="Black = identical">
              <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={blend} onChange={(e) => setBlend(e.target.checked)} />
              Diff
            </label>
          </div>
        </div>
      )}
      {mode === "slider" && (
        <div className={stage}>
          <Frame portrait={portrait}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(after.pathname)} alt={`Screenshot of ${to}`} className={img} />
            <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileUrl(before.pathname)} alt="" className="block h-full w-full bg-white object-cover object-top" />
            </div>
            <div aria-hidden className="absolute inset-y-0 w-0.5 bg-accent" style={{ left: `${cut}%` }} />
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
