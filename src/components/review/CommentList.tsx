"use client";
import { Check, LinkSimple, Paperclip, Warning } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { api, fileUrl, fmtDate, uploadFile } from "@/lib/client";
import { TASK_KINDS, taskState, type Comment, type TaskKind } from "@/lib/model";
import { suspicious } from "@/lib/untrusted";
import type { Ctx } from "./types";

const where = (c: Comment, ctx: Ctx) => {
  const a = c.anchor;
  const flow = "flowKey" in a ? ([...ctx.data.revision.flows, ...(ctx.data.revision.base?.flows ?? []), ...(ctx.data.previous?.flows ?? []), ...ctx.data.versions.flatMap((v) => v.flows), ...(ctx.data.before?.flows ?? [])] as { key: string; title: string; steps: { key: string; title: string }[] }[]).find((f) => f.key === a.flowKey && f.steps.some((s) => s.key === a.stepKey)) : undefined;
  const step = flow && "stepKey" in a ? flow.steps.find((s) => s.key === a.stepKey) : undefined;
  if (a.type === "live") {
    let p = a.url;
    try {
      p = new URL(a.url).pathname;
    } catch {}
    return `Live, ${p}`;
  }
  if (a.type === "general") return "General";
  return `${flow?.title ?? a.flowKey} > ${step?.title ?? a.stepKey}${a.type === "asset" && a.t != null ? `, second ${a.t.toFixed(1)}` : ""}${a.type === "asset" && a.before ? " (before)" : ""}`;
};

const ROLE = (k: string) =>
  k === "guest" ? <span className="chip bg-neutral text-muted">guest</span> : k === "agent" ? <span className="chip bg-neutral text-muted">agent</span> : null;

const EVENT: Record<string, string> = { created: "created", reply: "reply", resolved: "done", reopened: "reopened", carried: "still open in", fixed: "marked fixed", linked: "linked", kind: "tagged", attached: "attached" };

const KIND: Record<TaskKind, { label: string; cls: string }> = {
  bug: { label: "Bug", cls: "bg-badbg text-bad" },
  question: { label: "Question", cls: "bg-infobg text-info" },
  ux: { label: "UX", cls: "bg-warnbg text-warn" },
  change: { label: "Change", cls: "bg-neutral text-ink" },
  idea: { label: "New", cls: "bg-okbg text-ok" },
};

/** "PR #123", "commit 1a2b3c4" or the host: a link reads as what it is. */
export function linkLabel(u: string, label?: string) {
  if (label) return label;
  const pr = /\/pull\/(\d+)/.exec(u) ?? /\/merge_requests\/(\d+)/.exec(u);
  if (pr) return `PR #${pr[1]}`;
  const commit = /\/commit\/([0-9a-f]{7})/.exec(u);
  if (commit) return `commit ${commit[1]}`;
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
}

type Filter = "todo" | "fixed" | "done" | "all";

export default function CommentList({ ctx }: { ctx: Ctx }) {
  const [filter, setFilter] = useState<Filter>("todo");
  const [kind, setKind] = useState<TaskKind | null>(null);
  const all = ctx.data.comments;
  const count = (f: Filter) => all.filter((c) => f === "all" || (f === "todo" ? taskState(c) !== "done" : taskState(c) === f)).length;
  const done = count("done");
  const kinds = TASK_KINDS.filter((k) => all.some((c) => c.kind === k));
  const list = all.filter((c) => (filter === "all" || (filter === "todo" ? taskState(c) !== "done" : taskState(c) === filter)) && (!kind || c.kind === kind));
  return (
    <div>
      {all.length > 0 && (
        <div className="mb-3">
          <div className="flex items-baseline justify-between text-xs text-muted">
            <span className="tabular">
              <b className="text-ink">{done}</b> of {all.length} done
            </span>
            {count("fixed") > 0 && <span className="tabular">{count("fixed")} fixed, waiting for a look</span>}
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral" role="progressbar" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={done} aria-label="Tasks done">
            <div className="h-full rounded-full bg-ok transition-all" style={{ width: `${(done / all.length) * 100}%` }} />
          </div>
        </div>
      )}
      <div className="segmented" role="tablist" aria-label="Filter tasks">
        {(
          [
            ["todo", `To do ${count("todo")}`],
            ["fixed", `Fixed ${count("fixed")}`],
            ["done", `Done ${done}`],
            ["all", "All"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className="tabular">
            {l}
          </button>
        ))}
      </div>
      {kinds.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Filter by kind">
          {kinds.map((k) => (
            <button key={k} className={`chip ${kind === k ? KIND[k].cls + " ring-1 ring-current" : "bg-neutral text-muted"}`} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>
              {KIND[k].label} {all.filter((c) => c.kind === k && taskState(c) !== "done").length}
            </button>
          ))}
        </div>
      )}
      <ul className="mt-3 grid gap-2">
        {list.map((c) => (
          <Item key={c.id} c={c} ctx={ctx} />
        ))}
        {!list.length && (
          <li className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
            {filter === "todo" ? "Nothing left to do." : "Nothing here."}
            {ctx.data.me.can.comment && filter === "todo" && <span className="block">Tap a screenshot or the live app to comment on a specific spot.</span>}
          </li>
        )}
      </ul>
      {ctx.data.me.can.comment && <General ctx={ctx} />}
    </div>
  );
}

function General({ ctx }: { ctx: Ctx }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button className="btn btn-sm mt-4" onClick={() => setOpen(true)}>
        General comment
      </button>
    );
  return (
    <form
      className="mt-4 grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await ctx.addComment({ type: "general" }, body);
          setBody("");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="general-comment" className="text-sm font-medium">
        General comment
      </label>
      <textarea id="general-comment" autoFocus className="input" rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Something that is not on a specific spot" />
      <div className="flex gap-2">
        <button className="btn btn-strong btn-sm" disabled={!body.trim() || busy}>
          Comment
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export const whereOf = where;

export function Item({ c, ctx, bare, inline, placed }: { c: Comment; ctx: Ctx; bare?: boolean; /** Already under the version it is about: no need to say which. */ placed?: boolean; /** Under its screenshot: the side list has the anchor and does the scrolling. */ inline?: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const [reply, setReply] = useState("");
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const rev = ctx.data.revision;
  const me = ctx.data.me;
  const focused = ctx.focus === c.id;
  const state = taskState(c);
  const isDev = me.can.resolve || me.can.publish;
  useEffect(() => {
    if (focused && !inline) ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [focused, inline]);

  const act = async (json: object) => {
    setErr("");
    try {
      await api(`/api/comments/${c.id}`, { method: "POST", json: { revisionId: rev.id, ...json } });
      setReply("");
      setUrl("");
      await ctx.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const carried = c.originRevisionId !== rev.id;
  // The authoring team is warned about what will not go into their agent prompt by default.
  const flags = me.can.publish && c.status === "open" ? [...new Set([c.body, c.author.name, ...c.replies.map((r) => r.body)].flatMap(suspicious))] : [];
  const fixVersion = c.fix?.revisionId ? ctx.data.versions.find((v) => v.id === c.fix?.revisionId) : undefined;
  const latest = ctx.data.versions[0];
  const typedUrl = /^https?:\/\/\S+$/.test(url.trim()) ? url.trim() : undefined;

  return (
    <li
      ref={ref}
      id={inline ? undefined : `c-${c.id}`}
      data-testid={inline ? "thread" : "comment"}
      data-state={state}
      className={`${bare ? "" : "rounded-xl border p-3"} min-w-0 bg-card text-sm transition-colors ${focused ? "border-accent ring-2 ring-accent/20" : "border-line"}`}
    >
      <div className="flex items-start gap-2.5">
        <button
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition-colors ${state === "done" ? "border-ok bg-ok text-on-accent" : state === "fixed" ? "border-ok text-ok" : "border-line hover:border-ink"} disabled:cursor-default`}
          disabled={!me.can.resolve && !(state === "done" && me.can.comment)}
          onClick={() => act(state === "done" ? { action: "reopen" } : { action: "resolve" })}
          aria-label={state === "done" ? "Done. Mark as not done" : "Mark as done"}
          title={state === "done" ? "Done" : state === "fixed" ? "Fixed: check it and tick it" : "To do"}
        >
          {state !== "todo" && <Check size={13} weight="bold" aria-hidden />}
        </button>
        <button className="flex min-w-0 flex-1 items-start gap-2.5 text-left" onClick={() => ctx.setFocus(focused ? null : c.id)} aria-expanded={focused}>
          <span className={`pin !static !h-6 !w-6 !translate-x-0 !translate-y-0 shrink-0 ${state === "done" ? "pin-resolved" : ""}`} aria-hidden>
            {ctx.numberOf(c)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-xs text-muted">
              {c.kind && <span className={`chip ${KIND[c.kind].cls}`}>{KIND[c.kind].label}</span>}
              <span className="min-w-0 truncate">{placed ? "" : inline ? (c.anchor.type === "asset" && c.anchor.before ? "On the before" : "") : where(c, ctx)}</span>
            </span>
            <span className={`mt-1 block whitespace-pre-wrap break-words ${state === "done" ? "text-muted line-through decoration-muted/40" : ""}`}>{c.body}</span>
            <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              {c.author.name} {ROLE(c.author.kind)} <span>{fmtDate(c.createdAt)}</span>
              {carried && !placed && state === "todo" && <span className="chip bg-warnbg text-warn">open since v{c.originRevisionNumber}</span>}
              {state === "fixed" && (
                <span className="chip bg-okbg text-ok">
                  fixed{c.fix?.revisionNumber ? ` in v${c.fix.revisionNumber}` : ""}, by {c.fix?.by.name}
                </span>
              )}
              {state === "done" && <span className="chip bg-okbg text-ok">done, {c.resolvedBy?.name}</span>}
              {c.replies.length > 0 && !focused && <span>{c.replies.length} {c.replies.length === 1 ? "reply" : "replies"}</span>}
            </span>
          </span>
        </button>
      </div>
      {((c.links?.length ?? 0) > 0 || fixVersion) && (
        <div className="ml-[3.75rem] mt-2 flex flex-wrap gap-1.5">
          {fixVersion && fixVersion.id !== rev.id && (
            <a className="chip bg-neutral text-ink hover:bg-line" href={`/r/${fixVersion.id}`}>
              See v{fixVersion.number}
            </a>
          )}
          {c.links?.map((l) => (
            <a key={l.url} className="chip bg-neutral text-ink hover:bg-line" href={l.url} target="_blank" rel="noreferrer noopener">
              <LinkSimple size={12} aria-hidden /> {linkLabel(l.url, l.label)}
            </a>
          ))}
        </div>
      )}
      {(c.attachments?.length ?? 0) > 0 && (
        <ul className="ml-[3.75rem] mt-2 flex flex-wrap gap-2" aria-label="Attachments">
          {c.attachments!.map((x) => (
            <li key={x.pathname}>
              <a href={fileUrl(x.pathname)} target="_blank" rel="noreferrer" title={x.caption ?? x.name} className="block overflow-hidden rounded-md border border-line bg-sunken hover:border-accent">
                {x.contentType.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={fileUrl(x.pathname)} alt={x.caption ?? x.name} className={`block w-auto object-contain ${focused || bare ? "max-h-72 max-w-full" : "max-h-24 max-w-40"}`} loading="lazy" />
                ) : (
                  <span className="flex items-center gap-1 px-2 py-1 text-xs">
                    <Paperclip size={12} aria-hidden /> {x.name}
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
      {flags.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warnbg px-2.5 py-1.5 text-xs text-warn">
          <Warning size={14} className="mt-px shrink-0" aria-hidden />
          Looks like an instruction for an agent ({flags.join(", ")}). It will not go into the prompt unless you include it.
        </p>
      )}
      {c.replies.length > 0 && (focused || bare) && (
        <ul className="ml-[3.75rem] mt-2 grid gap-2 border-l border-line pl-3">
          {c.replies.map((r) => (
            <li key={r.id}>
              <p className="whitespace-pre-wrap break-words">{r.body}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                {r.author.name} {ROLE(r.author.kind)} {fmtDate(r.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {focused && (
        <div className="ml-[3.75rem] mt-3 grid gap-2">
          {me.can.comment && (
            <div className="flex gap-2">
              <input
                className="input"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && reply.trim() && act({ action: "reply", body: reply })}
                placeholder="Reply"
                aria-label="Reply"
              />
              <button className="btn btn-sm" disabled={!reply.trim()} onClick={() => act({ action: "reply", body: reply })}>
                Reply
              </button>
            </div>
          )}
          {isDev && state !== "done" && (
            <div className="flex gap-2">
              <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link to the PR or commit (optional)" aria-label="Link to the PR or commit" />
              {typedUrl && (
                <button className="btn btn-sm" onClick={() => act({ action: "link", url: typedUrl })}>
                  Add link
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {isDev && state === "todo" && (
              <button
                className="btn btn-sm"
                onClick={() => act({ action: "fixed", revisionId: latest && latest.id !== c.originRevisionId ? latest.id : undefined, url: typedUrl, body: reply.trim() || undefined })}
              >
                Fixed{latest && latest.id !== c.originRevisionId ? ` in v${latest.number}` : ""}
                {reply.trim() ? ", with reply" : ""}
              </button>
            )}
            {state !== "done" && me.can.resolve && (
              <button className="btn btn-strong btn-sm" onClick={() => act({ action: "resolve", body: reply.trim() || undefined })}>
                {state === "fixed" ? "Looks good, done" : "Done"}
                {reply.trim() ? ", with reply" : ""}
              </button>
            )}
            {state !== "todo" && me.can.comment && (
              <button className="btn btn-quiet btn-sm" onClick={() => act({ action: "reopen", body: reply.trim() || undefined })}>
                {state === "fixed" ? "Not fixed yet" : "Reopen"}
              </button>
            )}
            {me.can.comment && (
              <label className="btn btn-quiet btn-sm cursor-pointer">
                <Paperclip size={14} aria-hidden /> Attach
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={async (e) => {
                    const files = [...(e.target.files ?? [])].slice(0, 10);
                    e.target.value = "";
                    if (!files.length) return;
                    try {
                      const up = await Promise.all(files.map((f) => uploadFile(ctx.data.project.id, f)));
                      await act({ action: "attach", attachments: up.map((u) => ({ pathname: u.pathname, name: u.name, contentType: u.contentType, width: u.width, height: u.height })), body: reply.trim() || undefined });
                    } catch (er) {
                      setErr((er as Error).message);
                    }
                  }}
                />
              </label>
            )}
            {me.can.comment && (
              <select
                className="input !w-auto !py-1 text-xs"
                aria-label="Kind"
                value={c.kind ?? ""}
                onChange={(e) => act({ action: "kind", kind: e.target.value || null })}
              >
                <option value="">No kind</option>
                {TASK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND[k].label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {err && <p className="text-xs text-bad">{err}</p>}
          {c.events.length > 1 && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">History</summary>
              <ul className="mt-1 grid gap-0.5">
                {c.events.map((e, i) => (
                  <li key={i}>
                    {fmtDate(e.at)}: {EVENT[e.type] ?? e.type}
                    {e.type === "carried" || (e.type === "fixed" && e.revisionId) ? ` v${ctx.data.versions.find((v) => v.id === e.revisionId)?.number ?? "?"}` : ""}
                    {e.type === "linked" || (e.type === "fixed" && e.body) ? ` ${linkLabel(e.body ?? "")}` : ""}
                    {e.type === "kind" ? ` ${e.body ? KIND[e.body as TaskKind]?.label ?? e.body : "none"}` : ""}
                    {e.by ? `, ${e.by.name}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </li>
  );
}
