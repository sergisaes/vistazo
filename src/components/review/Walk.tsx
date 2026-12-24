"use client";
import { useMemo } from "react";
import { fileUrl } from "@/lib/client";
import type { Flow } from "@/lib/model";
import { distinct, pairOf } from "@/lib/pairs";
import { isPortrait, serverResults, statusOf, useComparisons, useStablePairs, type Status } from "./compare";
import Pins from "./Pins";
import { Frame } from "./Shot";
import type { Tool } from "./Sketch";
import type { Ctx } from "./types";

const STATUS: Partial<Record<Status, [string, string]>> = {
  changed: ["Changed", "bg-accent-soft text-accent-ink"],
  new: ["New", "bg-okbg text-ok"],
  gone: ["Removed", "bg-badbg text-bad"],
};

/**
 * The whole function from start to end, as it was (`before`) or as it is: every screen in
 * the order it is walked, big enough to read and to comment on.
 */
export default function Walk({
  ctx,
  side,
  before,
  flow,
  setFlow,
  tool,
  onOpen,
}: {
  ctx: Ctx;
  side: "before" | "now";
  /** The other side of the comparison: the base branch or the previous version. */
  before: { label: string; flows: Flow[] } | null;
  flow: string | null;
  setFlow: (key: string) => void;
  tool: Tool;
  /** Opens a screen in Changes. */
  onOpen: (key: string) => void;
}) {
  const { revision: r, project } = ctx.data;
  const mobileApp = project.platform === "mobile";
  const ps = useStablePairs(before, r, true);
  const known = useMemo(() => serverResults(r), [r]);
  const results = useComparisons(ps, known);
  const kept = useMemo(() => distinct(ps), [ps]);

  // Both sides list the same flows, so a flow that did not exist says so.
  const flows = [...r.flows, ...(before?.flows ?? []).filter((f) => !r.flows.some((x) => x.key === f.key))];
  const sel = flows.find((f) => f.key === flow) ?? flows[0];
  if (!sel) return <Empty>No screenshots in this version.</Empty>;
  const was = before?.flows.find((f) => f.key === sel.key)?.steps ?? [];
  const is = r.flows.find((f) => f.key === sel.key);
  const steps = side === "before" ? was : (is?.steps ?? []);
  const text = side === "before" ? before?.flows.find((f) => f.key === sel.key)?.description : is?.description;

  return (
    <section aria-label={side === "before" ? "How it was" : "How it is now"}>
      <header className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        {flows.length > 1 && (
          <div className="segmented max-w-full overflow-x-auto" role="radiogroup" aria-label="Flow">
            {flows.map((f) => (
              <button key={f.key} role="radio" aria-checked={f.key === sel.key} onClick={() => setFlow(f.key)}>
                {f.title}
              </button>
            ))}
          </div>
        )}
        <p className="text-sm text-muted">
          {before && (
            <>
              <b className={`tabular-nums ${side === "before" ? "text-ink" : "font-normal"}`}>{was.length} before</b>
              {" → "}
            </>
          )}
          <b className={`tabular-nums ${side === "now" ? "text-ink" : "font-normal"}`}>{is?.steps.length ?? 0} now</b> screens
        </p>
        {text && <p className="basis-full text-sm text-muted">{text}</p>}
      </header>
      {!steps.length && <Empty>{side === "before" ? "This could not be done before." : "This flow is gone."}</Empty>}
      <ol className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,270px),1fr))] items-start gap-x-7 gap-y-10">
        {steps.map((s, i) => {
          const a = s.assets.find((x) => x.kind === "image");
          const portrait = isPortrait(a, mobileApp);
          const key = `${sel.key}/${s.key}`;
          const pair = before && pairOf(kept, ps, key);
          const st = pair ? STATUS[statusOf(pair, results)] : undefined;
          return (
            <li key={s.key} data-screen={key} className={`min-w-0 scroll-mt-36 ${a && !portrait ? "sm:col-span-2" : ""}`}>
              <div className="mb-2 flex min-h-7 items-center gap-2">
                <span className="text-sm tabular-nums text-muted">{i + 1}</span>
                <h3 className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{s.title}</h3>
                {st && (
                  <button className={`chip shrink-0 hover:underline ${st[1]}`} onClick={() => onOpen(key)} title="See before and after">
                    {st[0]}
                  </button>
                )}
              </div>
              {a ? (
                <Frame portrait={portrait} clip={false} className="w-full">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(a.pathname)} alt={`${side === "before" ? "Before" : "Now"}: ${s.title}`} width={a.width} height={a.height} loading="lazy" className={`block h-auto w-full ${portrait ? "rounded-[17px]" : ""}`} />
                  <Pins ctx={ctx} asset={a} flowKey={sel.key} stepKey={s.key} tool={tool} rounded={portrait ? "rounded-[17px]" : ""} />
                </Frame>
              ) : (
                <Empty>No screenshot</Empty>
              )}
              {s.notes && <p className="mt-2 text-sm text-muted">{s.notes}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-6 py-14 text-center text-sm text-muted">{children}</p>;
}
