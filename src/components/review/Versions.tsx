"use client";
import { ArrowRight, ChatCircle, Check, CheckCircle, XCircle } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Ago, StateLabel } from "@/components/ui";
import { evolve, versionOf, type Screen } from "@/lib/evolution";
import { fileUrl } from "@/lib/client";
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
    if (!pin) {
      router.push(`/r/${versions.find((v) => v.number === version)?.id ?? latest.id}?review=screens&panel=comments#c-${c.id}`);
      return;
    }
    outer.setFocus(c.id);
    pin.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  };

  const cards = [...(d.before ? [{ number: 0 as number, v: null }] : []), ...versions.map((v) => ({ number: v.number, v }))];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10">
      <ol className="flex snap-x gap-3 overflow-x-auto pb-2" aria-label="Versions" data-testid="versions">
        {cards.map(({ number, v }, i) => {
          const cs = said.get(number) ?? [];
          const last = v?.id === latest.id;
          const text = v?.summary?.trim();
          // The concept's own description is already in the header.
          const note = text === d.review.purpose?.trim() ? undefined : text;
          return (
            <li key={number} className={`flex snap-start items-stretch gap-2 ${v || cs.length ? "min-w-[14.5rem] flex-1" : "shrink-0"}`} data-version={number}>
              {i > 0 && <ArrowRight size={18} weight="bold" className="mt-8 shrink-0 text-field" aria-hidden />}
              <div className={`flex min-w-0 flex-1 flex-col rounded-2xl border bg-card p-5 ${last ? "border-2 border-accent" : "border-line"}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {v ? (
                    <Link href={`/r/${v.id}?review=screens`} className="text-3xl font-semibold tracking-tight tabular hover:text-accent-ink" title={`Open v${v.number}`}>
                      v{v.number}
                    </Link>
                  ) : (
                    <span className="text-3xl font-semibold tracking-tight">Before</span>
                  )}
                  {last && <StateLabel stage={stage} label={stageLabel} />}
                  <span className={`text-sm text-muted ${last ? "w-full" : "ml-auto"}`}>{v ? <Ago t={v.createdAt} /> : d.before!.label}</span>
                </div>
                {note ? <p className="mt-2 line-clamp-6 text-base leading-snug">{note}</p> : !v && <p className="mt-2 text-base text-muted">How it was</p>}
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
              </div>
            </li>
          );
        })}
      </ol>

      {evolved.length > 0 && (
        <section aria-labelledby="v-screens">
          <div className="mb-6 flex flex-wrap items-center gap-4">
            <h2 id="v-screens" className="text-2xl font-semibold tracking-tight">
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
      {(once > 0 || !evolved.length) && (
        <button className="btn mx-auto min-h-12 px-6 text-base" onClick={onSee}>
          {evolved.length ? `See the ${once === 1 ? "screen" : `${once} screens`} new in v${latest.number}` : `See every screen of v${latest.number}`}
          <ArrowRight size={18} aria-hidden />
        </button>
      )}
    </div>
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
      <h3 className="text-xl font-semibold tracking-tight">
        {s.step} <span className="text-base font-normal text-muted">{s.flow}</span>
      </h3>
      {s.notes && <p className="mt-1 max-w-[80ch] text-base text-muted">{s.notes}</p>}
      <ol className={`mt-5 flex snap-x items-start gap-6 overflow-x-auto -mx-5 px-5 pb-9 ${s.stops.length > 2 ? "" : "justify-center max-sm:justify-start"}`}>
        {s.stops.map(({ version, shot }) => {
          const now = version === latest;
          const asset = { ...shot, kind: "image" } as Asset;
          const threads = (said.get(version) ?? []).filter((c) => c.anchor.type === "asset" && c.anchor.pathname === shot.pathname);
          // On the version it is about: the server keeps it alive on the latest one.
          const on = ctx.data.versions.find((v) => v.number === (version || latest))!;
          const own: Ctx = { ...ctx, addComment: (anchor, body) => ctx.addComment(anchor, body, on.id) };
          return (
            <li key={version} className={`snap-center ${portrait ? "min-w-[min(72vw,16.5rem)] max-w-[22rem] flex-1" : "min-w-[min(84vw,26rem)] max-w-[50rem] flex-1"}`} data-stop={version}>
              <p className="mb-3 flex items-center gap-2">
                <span className={`rounded-lg px-3 py-1 text-lg font-semibold tabular ${now ? "bg-accent text-on-accent" : "bg-neutral text-ink"}`}>{version ? `v${version}` : "Before"}</span>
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
            className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-lg font-semibold tabular ${on ? "border-accent bg-accent text-on-accent" : "border-line bg-card hover:border-field"}`}
          >
            v{v.number}
            {last && <span className="text-sm font-medium">Latest</span>}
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
