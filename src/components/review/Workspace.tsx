"use client";
import { Barcode, Browser, ChatCircle, ClockCounterClockwise, DeviceMobile, GitDiff, Images, ListChecks, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { screenChecks } from "@/lib/checks";
import { kitSize } from "@/lib/kit";
import CommentList from "./CommentList";
import DiffView, { Bar } from "./DiffView";
import FlowsView from "./FlowsView";
import { KitView } from "./Kit";
import LiveView from "./LiveView";
import OpenApp, { waysToOpen } from "./OpenApp";
import { SketchTools, type Tool } from "./Sketch";
import { TestPlan } from "./TestPlan";
import type { Ctx } from "./types";
import Walk from "./Walk";

export type View = "changes" | "before" | "screens" | "live";
export type Panel = "comments" | "kit" | "test";

/**
 * Review: the important part. In the middle, what changed, the whole function as it was and
 * as it is, or the app live; on the side, comments, the test kit and what to test.
 */
export default function Workspace({
  ctx,
  view,
  setView,
  panel: initial,
  flow,
}: {
  ctx: Ctx;
  view: View;
  setView: (v: View, flow?: string) => void;
  panel?: Panel | null;
  flow?: string | null;
}) {
  const { revision: r, review: rv, previous, comments, project: p } = ctx.data;
  const hasKit = kitSize(rv.testKit) > 0 || !!rv.testData?.trim();
  const all = [...(rv.testPlan ?? []), ...p.checklist, ...screenChecks(r)];
  const items = all.length;
  const done = all.filter((i) => r.checks[i.id]?.status === "ok").length;
  // Closed by default: comments already show under their screen, and the screens need the room.
  const [panel, setPanel] = useState<Panel | null>(initial ?? (view === "live" ? (hasKit ? "kit" : "comments") : null));
  const open = comments.filter((c) => c.status === "open").length;
  // When a comment is created or pointed at, the panel shows the comments
  // (state adjusted during render, the pattern React recommends).
  const [seen, setSeen] = useState(ctx.focus);
  if (ctx.focus !== seen) {
    setSeen(ctx.focus);
    if (ctx.focus && view !== "changes") setPanel("comments");
  }
  // What it is compared with: the base branch, or the version before this one.
  const before = r.base?.flows.length ? r.base : previous?.flows.length ? { label: `v${previous.number}`, flows: previous.flows } : null;
  const [walked, setWalked] = useState<string | null>(flow?.split("/")[0] ?? null);
  const [tool, setTool] = useState<Tool>("pin");
  // Videos and screens with several shots need the one-by-one view.
  const [single, setSingle] = useState(() => r.flows.some((f) => f.steps.some((s) => s.assets.length > 1 || s.assets.some((a) => a.kind !== "image"))));
  const tools = ctx.data.me.can.comment ? <SketchTools tool={tool} setTool={setTool} bar /> : null;

  // A comment picked in the list: go to its pin, in this view or in Changes.
  const focusId = ctx.focus;
  const anchored = comments.find((c) => c.id === focusId)?.anchor.type === "asset";
  // Once per comment picked: changing tabs afterwards is up to the person.
  const reached = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) reached.current = null;
    if (!focusId || !anchored || reached.current === focusId) return;
    const t = setTimeout(() => {
      const pin = document.querySelector(`[data-pin="${CSS.escape(focusId)}"]`);
      if (!pin) {
        if (view === "before" || (view === "screens" && !single)) setView("changes");
        return;
      }
      reached.current = focusId;
      const b = pin.getBoundingClientRect();
      if (b.top < 130 || b.bottom > innerHeight) pin.scrollIntoView({ block: "center" });
    }, 80);
    return () => clearTimeout(t);
    // Only when another comment is picked or the view changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, anchored, view]);
  const mobile = !r.liveUrl && waysToOpen(r).length > 0;
  const modes: [View, string, React.ReactNode, boolean][] = [
    [
      "changes",
      "Changes",
      <GitDiff key="d" size={16} aria-hidden />,
      !!previous ||
        !!r.base?.flows.length ||
        (ctx.data.me.kind === "user" && r.flows.length > 0),
    ],
    [
      "before",
      "Before",
      <ClockCounterClockwise key="p" size={16} aria-hidden />,
      !!before,
    ],
    [
      "screens",
      r.id !== ctx.data.latest.id ? `v${r.number}` : before ? "Now" : "Screens",
      <Images key="i" size={16} aria-hidden />,
      r.flows.length > 0,
    ],
    [
      "live",
      mobile || p.platform === "mobile" ? "On mobile" : "Live",
      mobile || p.platform === "mobile" ? (
        <DeviceMobile key="m" size={16} aria-hidden />
      ) : (
        <Browser key="b" size={16} aria-hidden />
      ),
      waysToOpen(r).length > 0,
    ],
  ];
  const panels: [Panel, string, number | string | null, React.ReactNode, boolean][] = [
    ["comments", "Comments", open, <ChatCircle key="c" size={16} aria-hidden />, true],
    ["kit", "Kit", kitSize(rv.testKit) || null, <Barcode key="k" size={16} aria-hidden />, hasKit],
    ["test", "Tests", items ? `${done}/${items}` : null, <ListChecks key="t" size={16} aria-hidden />, items > 0],
  ];
  const side = panel === null && (
    <div className="flex items-center gap-1">
      {panels
        .filter((x) => x[4])
        .map(([k, l, n, icon]) => (
          <button key={k} className="btn btn-quiet !px-2" onClick={() => setPanel(k)} aria-label={l} title={l} data-testid={`open-${k}`}>
            {icon}
            {k === "comments" && <span className="max-2xl:sr-only">{l}</span>}
            {n !== null && n !== 0 && <span className="count">{n}</span>}
          </button>
        ))}
    </div>
  );

  const switcher = (
    <div
      className="segmented max-w-full overflow-x-auto"
      role="tablist"
      aria-label="What to look at"
    >
      {modes.filter(([k, , , ok]) => ok || k === view).map(([k, l, icon]) => (
        <button
          key={k}
          role="tab"
          aria-selected={view === k}
          onClick={() => setView(k)}
        >
          {icon}
          {l}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`mx-auto grid w-full max-w-[120rem] grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-10 pt-4 ${panel ? "xl:grid-cols-[minmax(0,1fr)_26rem]" : ""}`}>
      <div className="min-w-0">
        {view !== "changes" && (
          <div className="mb-5">
            <Bar>
              {switcher}
              <div className="ml-auto flex flex-wrap items-center gap-3">
              {view !== "live" && (
                <>
                  {view === "screens" && (
                    <button className="btn btn-sm btn-quiet" onClick={() => setSingle(!single)}>
                      {single ? "Whole flow" : "One by one"}
                    </button>
                  )}
                  {(view === "before" || !single) && tools}
                </>
              )}
              {side}
              </div>
            </Bar>
          </div>
        )}
        {view === "screens" && single && <FlowsView ctx={ctx} initialFlow={flow} />}
        {(view === "before" || (view === "screens" && !single)) && (
          <Walk ctx={ctx} side={view === "before" ? "before" : "now"} before={before} flow={walked} setFlow={setWalked} tool={tool} onOpen={(k) => setView("changes", k)} />
        )}
        {view === "live" &&
          (r.liveUrl ? (
            <LiveView ctx={ctx} url={r.liveUrl} />
          ) : (
            <div className="grid gap-4">
              <p className="max-w-[70ch] text-sm text-muted">
                Open it on your phone with the QR and try it with the test kit.
                Comment on what you see on the screenshots or with a general
                comment.
              </p>
              <OpenApp revision={r} />
            </div>
          ))}
        {view === "changes" && (
          <DiffView
            lead={switcher}
            tool={tool}
            tools={tools}
            side={side}
            ctx={ctx}
            prev={previous}
            cur={r}
            versions={ctx.data.versions}
            reviewId={rv.id}
            canBaseline={ctx.data.me.kind === "user"}
            mobileApp={p.platform === "mobile" || mobile}
            initial={flow}
          />
        )}
      </div>

      {panel && <aside
        className="min-w-0 max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0 max-xl:z-30 max-xl:max-h-[62dvh] max-xl:overflow-y-auto max-xl:rounded-t-2xl max-xl:border-t max-xl:border-line max-xl:bg-paper max-xl:px-4 max-xl:pb-6 max-xl:shadow-[0_-12px_40px_-16px_rgb(0_0_0/0.35)] xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100dvh-5.5rem)] xl:overflow-y-auto xl:pr-1"
        aria-label="Review panel"
      >
        <div className="mb-4 flex items-center border-b border-line max-xl:sticky max-xl:top-0 max-xl:z-10 max-xl:bg-paper">
          <div className="tabs min-w-0 flex-1" role="tablist" aria-label="Review panel">
            {panels.filter((x) => x[4] || x[0] === panel || ctx.data.me.can.publish).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={panel === k} onClick={() => setPanel(k)}>
                {l}
                {n !== null && n !== 0 && <span className="count">{n}</span>}
              </button>
            ))}
          </div>
          <button className="btn btn-quiet !px-2" onClick={() => setPanel(null)} aria-label="Close panel" title="Close panel">
            <X size={16} aria-hidden />
          </button>
        </div>
        {panel === "comments" && <CommentList ctx={ctx} />}
        {panel === "kit" && <KitPanel ctx={ctx} />}
        {panel === "test" && <TestPlan ctx={ctx} compact />}
      </aside>}
    </div>
  );
}

function KitPanel({ ctx }: { ctx: Ctx }) {
  const { review: rv, project: p, me } = ctx.data;
  const notes = rv.testData?.trim();
  if (!kitSize(rv.testKit) && !notes && !rv.testKit?.url)
    return (
      <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
        This review has no test data.
        {me.can.publish && (
          <span className="block">
            Add it in &quot;Edit review and test kit&quot;, or publish it with
            your agent (vistazo publish --kit).
          </span>
        )}
      </p>
    );
  return (
    <div className="grid gap-5">
      {rv.testKit && (kitSize(rv.testKit) > 0 || rv.testKit.url) && (
        <KitView kit={rv.testKit} kinds={p.kinds} compact />
      )}
      {notes && (
        <div>
          <h3 className="mb-1.5 text-sm font-semibold">Test notes</h3>
          <pre className="whitespace-pre-wrap break-words rounded-lg bg-sunken p-3 font-mono text-sm leading-relaxed">
            {notes}
          </pre>
        </div>
      )}
      <p className="text-xs text-muted">Test data only, never real data.</p>
    </div>
  );
}
