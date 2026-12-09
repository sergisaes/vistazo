"use client";
import { useState } from "react";
import { fileUrl } from "@/lib/client";
import type { Comment, Step } from "@/lib/model";
import AssetViewer from "./AssetViewer";
import { isPortrait } from "./compare";
import { Thumb } from "./Shot";
import type { Ctx } from "./types";

export default function FlowsView({ ctx, initialFlow }: { ctx: Ctx; initialFlow?: string | null }) {
  const { revision } = ctx.data;
  const mobileApp = ctx.data.project.platform === "mobile";
  const [sel, setSel] = useState(() => {
    const [ik, is] = (initialFlow ?? "").split("/");
    const f = revision.flows.find((x) => x.key === ik) ?? revision.flows[0];
    return f ? `${f.key}/${f.steps.find((x) => x.key === is)?.key ?? f.steps[0]?.key ?? ""}` : "";
  });
  // Opening a comment brings its screen into view (state adjusted during render).
  const [seen, setSeen] = useState(ctx.focus);
  if (ctx.focus !== seen) {
    setSeen(ctx.focus);
    const a = ctx.data.comments.find((c) => c.id === ctx.focus)?.anchor;
    if (a && "stepKey" in a && revision.flows.some((f) => f.key === a.flowKey && f.steps.some((s) => s.key === a.stepKey))) setSel(`${a.flowKey}/${a.stepKey}`);
  }
  if (!revision.flows.length)
    return <p className="rounded-xl border border-dashed border-line p-8 text-center text-muted">This version has no screenshots. Open it in &quot;Live&quot; or &quot;On mobile&quot;.</p>;

  const [fk, sk] = sel.split("/");
  const flow = revision.flows.find((f) => f.key === fk) ?? revision.flows[0];
  const step = flow.steps.find((s) => s.key === sk) ?? flow.steps[0];
  const countFor = (fKey: string, sKey: string) => ctx.data.comments.filter((c) => c.status === "open" && "stepKey" in c.anchor && c.anchor.flowKey === fKey && c.anchor.stepKey === sKey).length;

  const img = (st: Step) => st.assets.find((a) => a.kind === "image");
  return (
    <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)]">
      <nav className="grid content-start gap-4 lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-6rem)] lg:w-[200px] lg:overflow-y-auto" aria-label="Screens">
        {revision.flows.map((f) => (
          <div key={f.key}>
            {revision.flows.length > 1 && <p className="mb-1.5 truncate text-sm font-semibold">{f.title}</p>}
            <ol className="-mx-1 flex gap-1 overflow-x-auto px-1 pt-1.5 lg:flex-wrap lg:overflow-visible">
              {f.steps.map((s, i) => {
                const n = countFor(f.key, s.key);
                const active = f.key === flow.key && s.key === step?.key;
                return (
                  <li key={s.key} className="shrink-0">
                    <button
                      onClick={() => setSel(`${f.key}/${s.key}`)}
                      aria-current={active ? "step" : undefined}
                      aria-label={`${i + 1}. ${s.title}${n ? `, ${n} open comments` : ""}`}
                      title={s.title}
                      className={`relative block rounded-[26px] p-1.5 transition ${active ? "bg-accent-soft ring-2 ring-accent" : "hover:bg-ink/5"}`}
                    >
                      <Thumb asset={img(s)} portrait={isPortrait(img(s), mobileApp)} />
                      {n > 0 && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent shadow-sm">
                          {n}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </nav>
      {step && <StepView ctx={ctx} flowKey={flow.key} step={step} mobileApp={mobileApp} />}
    </div>
  );
}

function StepView({ ctx, flowKey, step, mobileApp }: { ctx: Ctx; flowKey: string; step: Step; mobileApp: boolean }) {
  const [writing, setWriting] = useState(false);
  const [body, setBody] = useState("");
  const here = (c: Comment) => "stepKey" in c.anchor && c.anchor.flowKey === flowKey && c.anchor.stepKey === step.key;
  const ids = new Set(step.assets.map((a) => a.id));
  // Comments on this screen made on screenshots of earlier versions (carried over).
  const carried = ctx.data.comments.filter((c) => here(c) && c.anchor.type === "asset" && !ids.has(c.anchor.assetId));
  const stepComments = ctx.data.comments.filter((c) => here(c) && c.anchor.type === "step");

  return (
    <section className="min-w-0">
      <header className="mb-3 flex flex-wrap items-baseline gap-3">
        <h3 className="text-lg font-semibold">{step.title}</h3>
        {step.url && <code className="truncate font-mono text-xs text-muted">{step.url}</code>}
      </header>
      {step.notes && <p className="mb-3 text-sm text-muted">{step.notes}</p>}
      <div
        className={
          step.assets.some((a) => isPortrait(a, mobileApp) && a.kind === "image")
            ? "flex flex-wrap items-start justify-center gap-8"
            : `grid max-w-5xl gap-4 ${step.assets.length > 1 ? "xl:grid-cols-2" : ""}`
        }
      >
        {step.assets.map((a) => (
          <AssetViewer key={a.id} ctx={ctx} asset={a} flowKey={flowKey} stepKey={step.key} stepTitle={step.title} portrait={isPortrait(a, mobileApp)} />
        ))}
      </div>
      {!step.assets.length && <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">This screen has no screenshot. Try it in &quot;Live&quot; or &quot;On mobile&quot;.</p>}

      {carried.length > 0 && (
        <div className="mt-4 rounded-xl bg-warnbg p-3 text-sm">
          <p className="font-medium text-warn">Still open from earlier versions on this screen</p>
          <ul className="mt-2 grid gap-2">
            {carried.map((c) => {
              const a = c.anchor as Extract<typeof c.anchor, { type: "asset" }>;
              return (
                <li key={c.id} className="flex gap-3">
                  {a.pathname && (
                    <a
                      href={fileUrl(a.pathname)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="relative block h-16 w-24 shrink-0 overflow-hidden rounded-lg border border-line bg-card"
                      aria-label={`Original screenshot for comment ${ctx.numberOf(c)}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={fileUrl(a.pathname)} alt="" className="h-full w-full object-cover object-top" />
                      <span className="pin !h-4 !w-4 !border" style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }} />
                    </a>
                  )}
                  <button className="text-left" onClick={() => ctx.setFocus(c.id)}>
                    <b>#{ctx.numberOf(c)}</b> {c.body} <span className="text-muted">(v{c.originRevisionNumber})</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mt-4">
        {stepComments.map((c) => (
          <button key={c.id} onClick={() => ctx.setFocus(c.id)} className="mb-1 block text-left text-sm">
            <b>#{ctx.numberOf(c)}</b> {c.body}
          </button>
        ))}
        {ctx.data.me.can.comment &&
          (writing ? (
            <form
              className="mt-2 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await ctx.addComment({ type: "step", flowKey, stepKey: step.key }, body);
                setBody("");
                setWriting(false);
              }}
            >
              <input autoFocus className="input" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Comment on the whole screen" aria-label="Comment on the screen" />
              <button className="btn btn-strong" disabled={!body.trim()}>
                Comment
              </button>
            </form>
          ) : (
            <button className="btn btn-quiet btn-sm mt-2 -ml-2 text-muted" onClick={() => setWriting(true)}>
              Comment on the whole screen
            </button>
          ))}
      </div>
    </section>
  );
}
