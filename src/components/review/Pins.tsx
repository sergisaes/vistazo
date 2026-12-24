"use client";
import { useState } from "react";
import type { Asset, Mark } from "@/lib/model";
import type { Box } from "./compare";
import { boundsOf } from "@/lib/marks";
import Composer from "./Composer";
import { DrawSurface, SavedMarks, SketchTools, type Tool } from "./Sketch";
import type { Ctx } from "./types";

/**
 * Comment layer over a screenshot: its numbered pins, click anywhere to pin a comment
 * there, or click a changed zone to comment on that change.
 */
export default function Pins({ ctx, asset, flowKey, stepKey, zones = [], zoneCls = "", rounded = "", tool: shared }: { /** Tool picked in the page's toolbar; without it, the screenshot shows its own tools. */ tool?: Tool; ctx: Ctx; asset: Asset; flowKey: string; stepKey: string; zones?: Box[]; zoneCls?: string; rounded?: string }) {
  const [draft, setDraft] = useState<{ x: number; y: number; zone?: number; marks: Mark[] } | null>(null);
  const [own, setTool] = useState<Tool>("pin");
  const tool = shared ?? own;
  const can = ctx.data.me.can.comment;
  const pins = ctx.data.comments.filter((c) => c.anchor.type === "asset" && (c.anchor.assetId === asset.id || c.anchor.pathname === asset.pathname));
  const place = (e: React.MouseEvent<HTMLElement>) => {
    if (!can || draft) return;
    const r = e.currentTarget.closest("[data-pins]")!.getBoundingClientRect();
    setDraft({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, marks: [] });
  };
  return (
    <div
      data-pins
      className={`absolute inset-0 ${rounded} ${can ? "cursor-crosshair" : ""}`}
      onClick={place}
      onKeyDown={(e) => {
        if (!can || draft || e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        setDraft({ x: 0.5, y: 0.4, marks: [] });
      }}
      tabIndex={can ? 0 : -1}
      role={can ? "button" : undefined}
      aria-label={can ? "Comment on this screenshot: click the spot, or press Enter" : undefined}
    >
      {zones.map((b, i) => (
        <span
          key={i}
          onClick={(e) => {
            if (!can || draft) return;
            e.stopPropagation();
            setDraft({ x: Math.min(0.97, b.x + b.w / 2), y: Math.min(0.97, b.y + Math.min(b.h / 2, 0.03)), zone: i + 1, marks: [] });
          }}
          title={can ? `Comment on change ${i + 1}` : undefined}
          className={`absolute rounded-md border-2 border-accent bg-accent/10 transition-colors ${can ? "hover:bg-accent/25" : ""} ${zoneCls}`}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, "--at": b.y } as React.CSSProperties}
        >
          <span aria-hidden className="absolute bottom-full left-[-2px] mb-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-accent px-1 text-[11px] font-bold text-on-accent">
            {i + 1}
          </span>
        </span>
      ))}
      <SavedMarks comments={pins} focus={ctx.focus} />
      {can && (
        <>
          <DrawSurface tool={tool} pending={draft?.marks ?? []} onMark={(m, end) => setDraft((d) => (d ? { ...d, marks: [...d.marks, m] } : { ...end, marks: [m] }))} />
          {!shared && <SketchTools tool={tool} setTool={setTool} side />}
        </>
      )}
      {pins.map((c) => {
        const a = c.anchor as Extract<typeof c.anchor, { type: "asset" }>;
        return (
          <button
            key={c.id}
            data-pin={c.id}
            title={c.body}
            aria-label={`Comment ${ctx.numberOf(c)}: ${c.body.slice(0, 80)}`}
            onClick={(e) => {
              e.stopPropagation();
              ctx.setFocus(c.id);
            }}
            className={`pin ${c.status === "resolved" ? "pin-resolved" : ""} ${ctx.focus === c.id ? "ring-4 ring-accent/30" : ""}`}
            style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
          >
            {ctx.numberOf(c)}
          </button>
        );
      })}
      {draft && (
        <Composer
          x={draft.x}
          y={draft.y}
          hint={draft.zone ? `Change ${draft.zone}` : undefined}
          marks={draft.marks.length}
            avoid={drawnArea(draft.marks)}
          onUndo={() => setDraft((d) => (d && d.marks.length > 1 ? { ...d, marks: d.marks.slice(0, -1) } : null))}
          onCancel={() => setDraft(null)}
          onSave={async (body) => {
            await ctx.addComment({ type: "asset", flowKey, stepKey, assetId: asset.id, pathname: asset.pathname, x: draft.x, y: draft.y, ...(draft.marks.length ? { marks: draft.marks } : {}) }, body);
            setDraft(null);
          }}
        />
      )}
    </div>
  );
}

/** Area covered by the marks being drawn (to open the comment box beside it). */
function drawnArea(marks: Mark[]) {
  if (!marks.length) return undefined;
  const bs = marks.map(boundsOf);
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}
