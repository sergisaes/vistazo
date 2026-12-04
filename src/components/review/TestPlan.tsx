"use client";
import { Check, X } from "@phosphor-icons/react";
import { useState } from "react";
import { CopyButton } from "@/components/ui";
import { api } from "@/lib/client";
import { screenChecks } from "@/lib/checks";
import type { Go } from "./Overview";
import { ChangeBadge, Thumb } from "./Shot";
import type { Ctx } from "./types";

/**
 * What to test: first every screen that changed (from the automatic diff, nothing to
 * write), then this review's items, then the app's critical flows.
 */
export function TestPlan({ ctx, compact, go, thumbs = true }: { ctx: Ctx; compact?: boolean; go?: Go; thumbs?: boolean }) {
  const { project: p, review: rv, revision: r, me } = ctx.data;
  const [busy, setBusy] = useState("");
  const screens = screenChecks(r);
  const items = [...(rv.testPlan ?? []).map((i) => ({ ...i, from: "review" as const })), ...p.checklist.map((i) => ({ ...i, from: "app" as const }))];
  const total = items.length + screens.length;
  const done = [...items, ...screens].filter((i) => r.checks[i.id]?.status === "ok").length;
  if (!total)
    return <p className="text-sm text-muted">{me.can.publish ? "Nothing defined yet. Add what to test in \"Edit review and test kit\"." : "There is no list of things to test. Try what \"What changed\" describes."}</p>;

  const mark = async (id: string, status: "ok" | "fail") => {
    setBusy(id);
    try {
      await api(`/api/revisions/${r.id}/checks`, { method: "POST", json: { itemId: id, status: r.checks[id]?.status === status ? "pending" : status } });
      await ctx.reload();
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      <div className="mb-2 flex items-center gap-3">
        <p className="text-[13px] text-muted tabular" aria-live="polite">
          {done}/{total} · v{r.number}
        </p>
        <span className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-neutral" aria-hidden>
          <span className="block h-full rounded-full bg-ok transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
        </span>
      </div>
      {thumbs && screens.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-3" aria-label="Screens that changed">
          {screens.map((s) => {
            const c = r.checks[s.id];
            const st = c?.status;
            return (
              <li key={s.id} className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => go?.("review", { view: "changes", flow: s.key })}
                  disabled={!go}
                  title={s.title}
                  aria-label={`${s.title}: see the change`}
                  className={`relative rounded-[14px] p-1 transition ${st === "ok" ? "ring-2 ring-ok" : st === "fail" ? "ring-2 ring-bad" : go ? "hover:bg-ink/5" : ""}`}
                >
                  <Thumb asset={s.after ? { pathname: s.after } : undefined} portrait={p.platform === "mobile"} mini={compact} />
                  <ChangeBadge status={s.status} zones={s.zones} className="absolute -right-1.5 -top-1.5 scale-90" />
                </button>
                <span className="flex gap-1">
                  {(["ok", "fail"] as const).map((k) => (
                    <Mark key={k} k={k} on={st === k} disabled={!me.can.comment || busy === s.id} label={s.title} onClick={() => mark(s.id, k)} small />
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <ul className={`grid ${compact ? "gap-1" : "gap-1.5"}`}>
        {items.map((i) => {
          const c = r.checks[i.id];
          return (
            <li key={i.id} className="flex items-start gap-3 rounded-lg px-1 py-1.5">
              <div className="flex shrink-0 gap-1 pt-0.5">
                {(["ok", "fail"] as const).map((k) => (
                  <Mark key={k} k={k} on={c?.status === k} disabled={!me.can.comment || busy === i.id} label={i.title} onClick={() => mark(i.id, k)} />
                ))}
              </div>
              <div className="min-w-0 text-sm">
                <p className={c?.status === "ok" ? "text-muted" : "text-ink"}>{i.title}</p>
                <p className="text-xs text-muted">
                  {i.from === "app" ? "Critical flow of the app" : "From this review"}
                  {c && c.status !== "pending" ? `. ${c.status === "ok" ? "Works" : "Fails"} for ${c.by}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Mark({ k, on, disabled, label, onClick, small }: { k: "ok" | "fail"; on: boolean; disabled: boolean; label: string; onClick: () => void; small?: boolean }) {
  return (
    <button
      disabled={disabled}
      aria-pressed={on}
      aria-label={`${k === "ok" ? "Works" : "Fails"}: ${label}`}
      title={k === "ok" ? "Works" : "Fails"}
      onClick={onClick}
      className={`flex ${small ? "h-7 w-7" : "h-8 w-8"} items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
        on ? (k === "ok" ? "border-ok bg-ok text-okbg" : "border-bad bg-bad text-badbg") : "border-field/60 text-muted hover:border-ink/50 hover:text-ink"
      }`}
    >
      {k === "ok" ? <Check size={14} weight="bold" aria-hidden /> : <X size={14} weight="bold" aria-hidden />}
    </button>
  );
}

/** Test notes with a copy button. */
export function TestData({ ctx, onEdit }: { ctx: Ctx; onEdit?: () => void }) {
  const t = ctx.data.review.testData?.trim();
  if (!t)
    return onEdit ? (
      <p className="text-sm text-muted">
        No test data.{" "}
        <button className="font-medium text-accent-ink underline" onClick={onEdit}>
          Add them
        </button>
      </p>
    ) : (
      <p className="text-sm text-muted">No test data.</p>
    );
  return (
    <div className="rounded-lg bg-sunken p-3">
      <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-relaxed">{t}</pre>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs text-muted">Test data only, never real data.</span>
        <CopyButton text={t} />
      </div>
    </div>
  );
}
