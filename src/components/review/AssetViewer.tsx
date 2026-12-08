"use client";
import { useRef, useState } from "react";
import { fileUrl } from "@/lib/client";
import type { Asset, Mark } from "@/lib/model";
import { boundsOf } from "@/lib/marks";
import Composer from "./Composer";
import { DrawSurface, SavedMarks, SketchTools, type Tool } from "./Sketch";
import { Frame } from "./Shot";
import type { Ctx } from "./types";

/** Screenshot or video with anchored comments (numbered pins). */
export default function AssetViewer({
  ctx,
  asset,
  flowKey,
  stepKey,
  stepTitle,
  portrait = false,
}: {
  ctx: Ctx;
  asset: Asset;
  flowKey: string;
  stepKey: string;
  stepTitle?: string;
  /** A phone screenshot: shown in a phone frame, sized to fit the screen's height. */
  portrait?: boolean;
}) {
  const [draft, setDraft] = useState<{ x: number; y: number; t?: number; marks: Mark[] } | null>(null);
  const [tool, setTool] = useState<Tool>("pin");
  const video = useRef<HTMLVideoElement>(null);
  const pins = ctx.data.comments.filter((c) => c.anchor.type === "asset" && c.anchor.assetId === asset.id);
  const canComment = ctx.data.me.can.comment;

  // Keyboard: Enter or Space places the comment in the middle of the screenshot.
  const placeKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canComment || draft || e.target !== e.currentTarget) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    video.current?.pause();
    setDraft({ x: 0.5, y: 0.4, t: video.current ? video.current.currentTime : undefined, marks: [] });
  };
  const place = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canComment || draft) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = video.current ? video.current.currentTime : undefined;
    video.current?.pause();
    setDraft({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, t, marks: [] });
  };
  const drawable = canComment && asset.kind === "image";

  if (asset.kind === "artifact")
    return (
      <a href={fileUrl(asset.pathname)} className="card flex items-center gap-3 p-4 text-sm hover:border-field" download>
        <span className="chip bg-neutral text-ink">file</span>
        <span className="truncate">{asset.name}</span>
        <span className="ml-auto text-muted">Download</span>
      </a>
    );

  const phone = portrait && asset.kind === "image";
  const body = (
    <div className="relative">
      {asset.kind === "video" ? (
        <video ref={video} src={fileUrl(asset.pathname)} controls preload="metadata" className="w-full rounded-xl border border-line bg-black" aria-label={`Video: ${stepTitle ?? asset.name}`} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={fileUrl(asset.pathname)}
          alt={asset.caption || `Screenshot of "${stepTitle ?? asset.name}" on v${ctx.data.revision.number}`}
          width={asset.width}
          height={asset.height}
          className={phone ? "block h-auto max-h-[calc(100dvh-13rem)] w-auto max-w-full rounded-[17px]" : "h-auto w-full rounded-xl border border-line bg-white"}
        />
      )}
      {/* Comment layer. On video it leaves the controls bar free. */}
      <div
        data-testid={`asset-${asset.id}`}
        className={`absolute inset-0 ${phone ? "rounded-[17px]" : "rounded-xl"} ${asset.kind === "video" ? "bottom-12" : ""} ${canComment ? "cursor-crosshair" : ""}`}
        onClick={place}
        onKeyDown={placeKey}
        tabIndex={canComment ? 0 : -1}
        role={canComment ? "button" : undefined}
        aria-label={canComment ? "Comment on this screenshot. With a mouse, click the spot; with the keyboard, press Enter." : undefined}
      >
        {asset.kind === "image" && <SavedMarks comments={pins} focus={ctx.focus} />}
        {drawable && (
          <>
            <DrawSurface tool={tool} pending={draft?.marks ?? []} onMark={(m, end) => setDraft((d) => (d ? { ...d, marks: [...d.marks, m] } : { ...end, marks: [m] }))} />
            <SketchTools tool={tool} setTool={setTool} />
          </>
        )}
        {pins.map((c) => {
          const a = c.anchor as Extract<typeof c.anchor, { type: "asset" }>;
          return (
            <button
              key={c.id}
              title={c.body}
              aria-label={`Comment ${ctx.numberOf(c)}: ${c.body.slice(0, 80)}`}
              onClick={(e) => {
                e.stopPropagation();
                ctx.setFocus(c.id);
                if (video.current && a.t != null) video.current.currentTime = a.t;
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
            hint={draft.t != null ? `At second ${draft.t.toFixed(1)}` : undefined}
            marks={draft.marks.length}
            avoid={drawnArea(draft.marks)}
            onUndo={() => setDraft((d) => (d && d.marks.length > 1 ? { ...d, marks: d.marks.slice(0, -1) } : null))}
            onCancel={() => setDraft(null)}
            onSave={async (body) => {
              const { marks, ...at } = draft;
              await ctx.addComment({ type: "asset", flowKey, stepKey, assetId: asset.id, ...at, ...(marks.length ? { marks } : {}) }, body);
              setDraft(null);
            }}
          />
        )}
      </div>
    </div>
  );
  return (
    <figure className={phone ? "flex flex-col items-center" : "w-full"}>
      {phone ? (
        <Frame portrait clip={false}>
          {body}
        </Frame>
      ) : (
        body
      )}
      {asset.caption && <figcaption className="mt-2 max-w-prose text-center text-xs text-muted">{asset.caption}</figcaption>}
    </figure>
  );
}

/** Area covered by the marks being drawn (to open the comment box beside it). */
function drawnArea(marks: Mark[]) {
  if (!marks.length) return undefined;
  const bs = marks.map(boundsOf);
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}
