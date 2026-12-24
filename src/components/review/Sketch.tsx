"use client";
import { ArrowUpRight, MapPin, PencilSimple, Square } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { MARK_COLOR, markPath, simplify } from "@/lib/marks";
import type { Comment, Mark } from "@/lib/model";

/**
 * Drawing on a screenshot: the reviewer picks a pin (click to comment), a pen, a box or
 * an arrow. Whatever they draw goes with their comment and reaches the agent as an image.
 */
export type Tool = "pin" | "pen" | "box" | "arrow";

const TOOLS: { k: Tool; label: string; Icon: typeof MapPin }[] = [
  { k: "pin", label: "Comment on a spot", Icon: MapPin },
  { k: "pen", label: "Draw freehand", Icon: PencilSimple },
  { k: "box", label: "Draw a box", Icon: Square },
  { k: "arrow", label: "Draw an arrow", Icon: ArrowUpRight },
];

/** `bar`: in a toolbar, for every screenshot on the page. `side`: a vertical pill beside the screenshot (where it covers nothing), not on top of it. */
export function SketchTools({ tool, setTool, className = "", side = false, bar = false }: { tool: Tool; setTool: (t: Tool) => void; className?: string; side?: boolean; bar?: boolean }) {
  return (
    <div
      role="toolbar"
      aria-label="Mark the screenshot"
      onClick={(e) => e.stopPropagation()}
      className={`${bar ? "inline-flex" : "absolute z-30 flex shadow-sm backdrop-blur"} gap-0.5 rounded-full border border-line bg-card/90 p-0.5 ${bar ? "" : side ? "left-full top-0 ml-3 flex-col" : "right-2 top-2"} ${className}`}
    >
      {TOOLS.map(({ k, label, Icon }) => (
        <button
          key={k}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={tool === k}
          data-testid={`tool-${k}`}
          onClick={() => setTool(k)}
          className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${tool === k ? "bg-ink text-card" : "text-muted hover:bg-ink/5 hover:text-ink"}`}
        >
          <Icon size={15} weight={tool === k ? "bold" : "regular"} />
        </button>
      ))}
    </div>
  );
}

function Paths({ marks, opacity = 1, live = false }: { marks: Mark[]; opacity?: number; live?: boolean }) {
  return marks.map((m, i) => (
    <path
      key={i}
      d={markPath(m, 1000, 1000)}
      fill={m.kind === "box" ? MARK_COLOR : "none"}
      fillOpacity={0.08}
      stroke={MARK_COLOR}
      strokeOpacity={opacity}
      strokeWidth={live ? 3.5 : 3}
      strokeLinecap="round"
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
  ));
}

/** What reviewers already drew: the focused comment's marks stand out. */
export function SavedMarks({ comments, focus }: { comments: Comment[]; focus: string | null }) {
  const drawn = comments.filter((c) => c.anchor.type === "asset" && c.anchor.marks?.length && (c.status === "open" || c.id === focus));
  if (!drawn.length) return null;
  return (
    <svg aria-hidden viewBox="0 0 1000 1000" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
      {drawn.map((c) => (
        <g key={c.id}>
          <Paths marks={(c.anchor as { marks: Mark[] }).marks} opacity={!focus || focus === c.id ? 1 : 0.35} />
        </g>
      ))}
    </svg>
  );
}

/**
 * Surface that turns pointer drags into marks while a drawing tool is picked. `pending`
 * are the marks of the comment being written (shown as you go); each finished mark is
 * handed over with the point where it ended, where the comment box opens.
 */
export function DrawSurface({ tool, pending, onMark }: { tool: Tool; pending: Mark[]; onMark: (m: Mark, end: { x: number; y: number }) => void }) {
  const [live, setLive] = useState<Mark | null>(null);
  const box = useRef<DOMRect | null>(null);
  if (tool === "pin") return pending.length ? <svg aria-hidden viewBox="0 0 1000 1000" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 z-10 h-full w-full"><Paths marks={pending} live /></svg> : null;
  const at = (e: React.PointerEvent) => {
    const r = box.current!;
    const c = (v: number) => Math.min(1, Math.max(0, v));
    return [c((e.clientX - r.left) / r.width), c((e.clientY - r.top) / r.height)];
  };
  return (
    <svg
      data-testid="draw-surface"
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      className="absolute inset-0 z-10 h-full w-full cursor-crosshair touch-none"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        box.current = e.currentTarget.getBoundingClientRect();
        const [x, y] = at(e);
        setLive({ kind: tool, pts: [x, y, x, y] });
      }}
      onPointerMove={(e) => {
        if (!live) return;
        const [x, y] = at(e);
        setLive(tool === "pen" ? { kind: "pen", pts: [...live.pts, x, y] } : { kind: tool, pts: [live.pts[0], live.pts[1], x, y] });
      }}
      onPointerUp={() => {
        if (!live) return;
        const [x0, y0] = live.pts;
        const x1 = live.pts[live.pts.length - 2], y1 = live.pts[live.pts.length - 1];
        setLive(null);
        // A click without a drag is not a mark.
        if (Math.hypot(x1 - x0, y1 - y0) < 0.01 && live.pts.length <= 6) return;
        const m = live.kind === "pen" ? { kind: "pen" as const, pts: simplify(live.pts) } : live;
        // The comment box opens where it makes sense: an arrow's head, a box's top-right corner.
        const end = m.kind === "box" ? { x: Math.max(x0, x1), y: Math.min(y0, y1) } : { x: x1, y: y1 };
        onMark(m, { x: Math.min(0.97, end.x), y: Math.min(0.97, end.y) });
      }}
    >
      <Paths marks={pending} live />
      {live && <Paths marks={[live]} live />}
    </svg>
  );
}
