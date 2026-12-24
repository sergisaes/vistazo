"use client";
import { useLayoutEffect, useRef, useState } from "react";

/** Floating box to write a comment on the marked spot. */
export default function Composer({
  x,
  y,
  onSave,
  onCancel,
  hint,
  marks = 0,
  onUndo,
  avoid,
}: {
  x: number;
  y: number;
  onSave: (body: string) => Promise<void>;
  onCancel: () => void;
  hint?: string;
  /** Marks drawn for this comment (the reviewer can keep drawing while writing). */
  marks?: number;
  onUndo?: () => void;
  /** Area to keep visible (what was drawn): the box opens beside it, never on top. */
  avoid?: { x0: number; y0: number; x1: number; y1: number };
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  // Right of the spot (or of the drawing), unless that runs out of room: then left of it.
  const toRight = avoid ? avoid.x1 < 0.6 || avoid.x0 < 0.35 : x <= 0.6;
  const left = toRight ? `calc(${(avoid ? avoid.x1 : x) * 100}% + 16px)` : undefined;
  const right = toRight ? undefined : `calc(${(1 - (avoid ? avoid.x0 : x)) * 100}% + 16px)`;
  const top = avoid ? avoid.y0 : y;
  const box = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const f = box.current;
    if (!f) return;
    f.style.transform = "";
    const r = f.getBoundingClientRect();
    const over = r.left < 8 ? 8 - r.left : Math.min(0, document.documentElement.clientWidth - 8 - r.right);
    if (over) f.style.transform = `translateX(${over}px)`;
  }, [left, right]);
  return (
    <>
      <span className="pin" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} aria-hidden>
        +
      </span>
      <form
        ref={box}
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!body.trim()) return;
          setBusy(true);
          try {
            await onSave(body);
          } finally {
            setBusy(false);
          }
        }}
        className="absolute z-20 w-[min(18rem,calc(100vw-3rem))] rounded-xl border border-line bg-card p-3 shadow-[0_16px_40px_rgb(var(--shadow)/0.25)]"
        style={{ left, right, top: `max(0px, min(calc(${top * 100}% - 12px), calc(100% - 170px)))` }}
      >
        {hint && <p className="mb-2 truncate text-xs text-muted">{hint}</p>}
        {marks > 0 && (
          <p className="mb-2 flex items-center gap-2 text-xs text-muted">
            <span>
              {marks} {marks === 1 ? "mark" : "marks"} · keep drawing to add more
            </span>
            {onUndo && (
              <button type="button" className="ml-auto font-medium text-ink underline-offset-2 hover:underline" onClick={onUndo}>
                Undo
              </button>
            )}
          </p>
        )}
        <textarea
          autoFocus
          data-testid="composer"
          className="input text-sm"
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={marks ? "What did you mark?" : "What do you see here?"}
          aria-label="Comment"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit();
            if (e.key === "Escape") onCancel();
          }}
        />
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-strong" disabled={busy || !body.trim()}>
            Comment
          </button>
        </div>
      </form>
    </>
  );
}
