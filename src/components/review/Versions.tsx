"use client";
import { ArrowRight, ArrowSquareOut, ChatCircle, Check, CheckCircle, Plus, X, XCircle } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Ago, StateLabel } from "@/components/ui";
import { evolve, versionOf, type Screen } from "@/lib/evolution";
import { api, fileUrl } from "@/lib/client";
import { latestVerdicts, type Stage } from "@/lib/flow";
import { taskState, type Asset, type Comment } from "@/lib/model";
import { Item } from "./CommentList";
import { isPortrait } from "./compare";
import Pins from "./Pins";
import { Frame } from "./Shot";
import { SketchTools, type Tool } from "./Sketch";
import type { Ctx, ReviewData } from "./types";

const V = {
  approve: { Icon: CheckCircle, cls: "text-ok", text: "approved" },
  changes: { Icon: XCircle, cls: "text-warn", text: "asked for changes" },
  comment: { Icon: ChatCircle, cls: "text-muted", text: "commented" },
} as const;

/** "done in v3", "fixed in v3" or nothing while it is open. */
function outcome(c: Comment, d: ReviewData) {
  const s = taskState(c);
  if (s === "todo") return null;
  const n = c.fix?.revisionNumber ?? d.versions.find((v) => v.id === c.resolvedInRevisionId)?.number;
  const word = s === "done" ? "done" : "fixed";
  return n && n > c.originRevisionNumber ? `${word} in v${n}` : word;
}

/**
 * Versions: how the design got here. First each version with its note and what was said
 * about it; then every screen that was designed more than once, all its versions side by
 * side and big, with the comments under the one they are about.
 */
export default function Versions({ ctx: outer, stage, stageLabel, onSee }: { ctx: Ctx; stage: Stage; stageLabel: string; onSee: () => void }) {
  const d = outer.data;
  const [tool, setTool] = useState<Tool>("pin");
  const router = useRouter();
  const versions = useMemo(() => [...d.versions].sort((a, b) => a.number - b.number), [d.versions]);
  const latest = versions[versions.length - 1];
  const screens = useMemo(() => evolve(versions, d.before), [versions, d.before]);
  const said = useMemo(() => {
    const m = new Map<number, Comment[]>();
    for (const c of d.history) {
      const n = versionOf(c, versions, d.before);
      m.set(n, [...(m.get(n) ?? []), c]);
    }
    return m;
  }, [d.history, versions, d.before]);
  const ctx: Ctx = { ...outer, data: { ...d, comments: d.history } };
  // Designed more than once. The ones that went through the most versions tell the most.
  const evolved = screens.filter((s) => s.stops.length > 1).sort((a, b) => b.stops.length - a.stops.length);
  const once = screens.filter((s) => s.stops.length === 1 && s.stops[0].version === latest.number).length;
  const mobileApp = d.project.platform === "mobile";

  const show = (c: Comment, version: number) => {
    const pin = document.querySelector(`[data-pin="${CSS.escape(c.id)}"]`);
    if (c.anchor.type === "general") return outer.setFocus(outer.focus === c.id ? null : c.id);
    if (!pin) {
      router.push(`/r/${versions.find((v) => v.number === version)?.id ?? latest.id}?review=screens&panel=comments#c-${c.id}`);
      return;
    }
    outer.setFocus(c.id);
    pin.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  };

  const cards = [...(d.before ? [{ number: 0 as number, v: null }] : []), ...versions.map((v) => ({ number: v.number, v }))];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <ol className="flex snap-x gap-3 overflow-x-auto pb-2 max-sm:flex-col" aria-label="Versions" data-testid="versions">
        {cards.map(({ number, v }, i) => {
          const cs = said.get(number) ?? [];
          const last = v?.id === latest.id;
          const text = v?.summary?.trim();
          // The concept's own description is already in the header.
          const note = text === d.review.purpose?.trim() ? undefined : text;
          return (
            <li key={number} className={`flex snap-start items-stretch gap-2 max-sm:flex-col ${v || cs.length ? "min-w-[13rem] flex-1" : "shrink-0"}`} data-version={number}>
              {i > 0 && <ArrowRight size={16} weight="bold" className="shrink-0 text-field max-sm:mx-auto max-sm:rotate-90 sm:mt-5" aria-hidden />}
              <div className={`flex min-w-0 flex-1 flex-col rounded-xl border bg-card p-4 ${last ? "border-2 border-accent" : "border-line"}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {v ? (
                    <VersionTitle v={v} />
                  ) : (
                    <span className="text-xl font-semibold tracking-tight">Before</span>
                  )}
                  {last && <StateLabel stage={stage} label={stageLabel} />}
                  <span className={`text-xs text-muted ${last ? "w-full" : "ml-auto"}`}>{v ? <Ago t={v.createdAt} /> : d.before!.label}</span>
                </div>
                {note ? <p className="mt-2 line-clamp-6 text-sm leading-snug">{note}</p> : !v && <p className="mt-2 text-sm text-muted">How it was</p>}
                {v && <Links v={v} ctx={outer} strong={last} />}
                {latestVerdicts(v?.verdicts ?? []).map((x, k) => {
                  const I = V[x.kind];
                  return (
                    <p key={k} className="mt-2 flex items-start gap-1.5 text-sm">
                      <I.Icon size={18} weight="fill" className={`mt-px shrink-0 ${I.cls}`} aria-hidden />
                      <span>
                        <b className="font-semibold">{x.author.name}</b> {I.text}
                        {x.note && <span className="text-muted">: {x.note}</span>}
                      </span>
                    </p>
                  );
                })}
                <Said cs={cs} ctx={ctx} onPick={(c) => show(c, number)} />
                {v && d.me.can.comment && <Say n={v.number} onSay={(body) => outer.addComment({ type: "general" }, body, v.id)} />}
              </div>
            </li>
          );
        })}
      </ol>

      {evolved.length > 0 && (
        <section aria-labelledby="v-screens">
          <div className="mb-6 flex flex-wrap items-center gap-4">
            <h2 id="v-screens" className="text-lg font-semibold">
              How each screen evolved
            </h2>
            <div className="ml-auto">{d.me.can.comment && <SketchTools tool={tool} setTool={setTool} bar />}</div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
            {evolved.map((s) => (
              <Strip key={s.key} s={s} ctx={ctx} said={said} tool={tool} latest={latest.number} mobileApp={mobileApp} />
            ))}
          </div>
        </section>
      )}
      {(once > 0 || (!evolved.length && screens.length > 0)) && (
        <button className="btn mx-auto min-h-10 px-4" onClick={onSee}>
          {evolved.length ? `See the ${once === 1 ? "screen" : `${once} screens`} new in v${latest.number}` : `See every screen of v${latest.number}`}
          <ArrowRight size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

type Ver = ReviewData["versions"][number];

/** The number opens the version: its screens, or its design when that lives elsewhere. */
function VersionTitle({ v }: { v: Ver }) {
  const cls = "text-xl font-semibold tracking-tight tabular hover:text-accent-ink";
  if (!v.screens && v.links.length)
    return (
      <a href={v.links[0].url} target="_blank" rel="noopener noreferrer" className={cls} title={`Open v${v.number}`}>
        v{v.number}
      </a>
    );
  return v.screens ? (
    <Link href={`/r/${v.id}?review=screens`} className={cls} title={`Open v${v.number}`}>
      v{v.number}
    </Link>
  ) : (
    <span className="text-xl font-semibold tracking-tight tabular">v{v.number}</span>
  );
}

/** Where the design of a version opens: its Claude artifact, Figma… The team adds and removes them here. */
function Links({ v, ctx, strong }: { v: Ver; ctx: Ctx; strong: boolean }) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const team = ctx.data.me.can.publish;
  const send = async (method: "POST" | "DELETE", link: string) => {
    setErr("");
    try {
      await api(`/api/revisions/${v.id}/links`, { method, json: { url: link } });
      setUrl("");
      setAdding(false);
      await ctx.reload();
    } catch (e) {
      setErr((e as Error).message === "Invalid data" ? "Paste the whole link: https://…" : (e as Error).message);
    }
  };
  return (
    <div className="mt-3 grid gap-1.5">
      {v.links.map((l) => (
        <span key={l.url} className="group/link flex items-center gap-1">
          <a href={l.url} target="_blank" rel="noopener noreferrer" className={`btn min-w-0 flex-1 ${strong ? "btn-strong" : ""}`} title={l.url} data-testid="open-design">
            <span className="truncate">{l.label}</span> <ArrowSquareOut size={15} className="shrink-0" aria-hidden />
          </a>
          {team && (
            <button className="btn btn-quiet btn-sm !px-1.5 opacity-60 hover:opacity-100" onClick={() => send("DELETE", l.url)} aria-label={`Remove link ${l.label} from v${v.number}`} title="Remove link">
              <X size={13} aria-hidden />
            </button>
          )}
        </span>
      ))}
      {team &&
        (adding ? (
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void send("POST", url.trim());
            }}
          >
            <input autoFocus className="input min-w-0 !py-1" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAdding(false)} placeholder="https://claude.ai/…" aria-label={`Link to the design of v${v.number}`} />
            <button className="btn btn-sm" disabled={!url.trim()}>
              Add
            </button>
          </form>
        ) : (
          <button className="inline-flex items-center gap-1 justify-self-start text-xs text-muted hover:text-ink" onClick={() => setAdding(true)}>
            <Plus size={12} aria-hidden /> {v.links.length ? "Another link" : "Link to the design"}
          </button>
        ))}
      {err && <p className="text-xs text-bad">{err}</p>}
    </div>
  );
}

/** A comment about the version as a whole. */
function Say({ n, onSay }: { n: number; onSay: (body: string) => Promise<void> }) {
  const [body, setBody] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button className="btn btn-sm mt-3 self-start" onClick={() => setOpen(true)}>
        <ChatCircle size={15} aria-hidden /> Comment
      </button>
    );
  return (
    <form
      className="mt-3 grid gap-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSay(body);
          setBody("");
          setOpen(false);
        } finally {
          setBusy(false);
        }
      }}
    >
      <textarea autoFocus className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} placeholder={`What do you think of v${n}?`} aria-label={`Comment on v${n}`} />
      <span className="flex gap-1.5">
        <button className="btn btn-strong btn-sm" disabled={busy || !body.trim()}>
          Comment
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** What was said about a version, one line each, and how it ended. */
function Said({ cs, ctx, onPick }: { cs: Comment[]; ctx: Ctx; onPick: (c: Comment) => void }) {
  const [all, setAll] = useState(false);
  if (!cs.length) return <p className="mt-auto flex items-center gap-1.5 pt-4 text-sm text-muted">No comments</p>;
  return (
    <ul className="mt-4 grid gap-2 border-t border-line pt-3" aria-label="Comments on this version">
      {(all ? cs : cs.slice(0, 3)).map((c) => {
        const end = outcome(c, ctx.data);
        // Not on a screenshot: it opens right here, to answer it or tick it.
        if (c.anchor.type === "general" && ctx.focus === c.id) return <Item key={c.id} c={c} ctx={ctx} inline placed />;
        return (
          <li key={c.id}>
            <button className="flex w-full items-start gap-2 text-left text-sm hover:text-accent-ink" onClick={() => onPick(c)}>
              <span className={`pin !static !h-6 !w-6 !translate-x-0 !translate-y-0 shrink-0 ${end ? "pin-resolved" : ""}`} aria-hidden>
                {end ? <Check size={13} weight="bold" /> : ctx.numberOf(c)}
              </span>
              <span className="min-w-0">
                <span className="line-clamp-2 break-words">{c.body}</span>
                <span className="text-xs text-muted">
                  {c.author.name}
                  {end && <b className="font-medium text-ok"> · {end}</b>}
                </span>
              </span>
            </button>
          </li>
        );
      })}
      {cs.length > 3 && (
        <li>
          <button className="text-sm font-medium text-accent-ink hover:underline" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Show fewer" : `${cs.length - 3} more`}
          </button>
        </li>
      )}
    </ul>
  );
}

/** One screen, from its first version to the current one. */
function Strip({ s, ctx, said, tool, latest, mobileApp }: { s: Screen; ctx: Ctx; said: Map<number, Comment[]>; tool: Tool; latest: number; mobileApp: boolean }) {
  const portrait = isPortrait(s.stops[s.stops.length - 1].shot as Asset, mobileApp);
  return (
    <article className={`min-w-0 rounded-2xl border border-line bg-card px-5 pt-5 ${s.stops.length > 2 ? "xl:col-span-2" : ""}`} data-screen={s.key} aria-label={`${s.flow}, ${s.step}`}>
      <h3 className="text-base font-semibold">
        {s.step} <span className="text-sm font-normal text-muted">{s.flow}</span>
      </h3>
      {s.notes && <p className="mt-1 max-w-[80ch] text-sm text-muted">{s.notes}</p>}
      <ol className={`mt-5 flex snap-x items-start gap-6 overflow-x-auto -mx-5 px-5 pb-9 ${s.stops.length > 2 ? "" : "justify-center max-sm:justify-start"}`}>
        {s.stops.map(({ version, shot }) => {
          const now = version === latest;
          const asset = { ...shot, kind: "image" } as Asset;
          const threads = (said.get(version) ?? []).filter((c) => c.anchor.type === "asset" && c.anchor.pathname === shot.pathname);
          // On the version it is about: the server keeps it alive on the latest one.
          const on = ctx.data.versions.find((v) => v.number === (version || latest))!;
          const own: Ctx = { ...ctx, addComment: (anchor, body) => ctx.addComment(anchor, body, on.id) };
          return (
            <li key={version} className={`snap-center ${portrait ? "min-w-[min(66vw,13rem)] max-w-[16rem] flex-1" : "min-w-[min(84vw,22rem)] max-w-[40rem] flex-1"}`} data-stop={version}>
              <p className="mb-3 flex items-center gap-2">
                <span className={`rounded-lg px-2 py-0.5 text-sm font-semibold tabular ${now ? "bg-accent text-on-accent" : "bg-neutral text-ink"}`}>{version ? `v${version}` : "Before"}</span>
                {now && <span className="text-sm font-medium text-accent-ink">Latest</span>}
              </p>
              <Frame portrait={portrait} clip={false} className="w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(shot.pathname)} alt={`${version ? `v${version}` : "Before"}: ${s.step}`} width={shot.width} height={shot.height} loading="lazy" className={`block h-auto w-full ${portrait ? "rounded-[17px]" : ""}`} />
                <Pins ctx={own} asset={asset} flowKey={s.flowKey} stepKey={s.stepKey} tool={tool} rounded={portrait ? "rounded-[17px]" : ""} />
              </Frame>
              {threads.length > 0 && (
                <ul className="mt-4 grid gap-2" aria-label={`Comments on ${version ? `v${version}` : "before"}`}>
                  {threads.map((c) => (
                    <Item key={c.id} c={c} ctx={own} inline placed />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </article>
  );
}

/** The versions in one row, to move between them without leaving the screens. */
export function VersionSwitch({ ctx, view }: { ctx: Ctx; view: string }) {
  const { versions, revision: r, history, before } = ctx.data;
  if (versions.length < 2) return null;
  const list = [...versions].sort((a, b) => a.number - b.number);
  const n = (v: number) => history.filter((c) => versionOf(c, versions, before) === v).length;
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label="Version" data-testid="version-switch">
      {list.map((v, i) => {
        const on = v.id === r.id;
        const last = i === list.length - 1;
        return (
          <Link
            key={v.id}
            href={`/r/${v.id}?review=${last && view !== "live" ? "changes" : "screens"}`}
            aria-current={on ? "page" : undefined}
            title={v.summary?.trim() || undefined}
            className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm font-semibold tabular ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-card hover:border-field"}`}
          >
            v{v.number}
            {last && <span className="font-medium">Latest</span>}
            {n(v.number) > 0 && (
              <span className="inline-flex items-center gap-1 text-sm font-medium">
                <ChatCircle size={16} aria-hidden /> {n(v.number)}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
