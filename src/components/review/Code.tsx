"use client";
import { ArrowSquareOut, CaretRight, FileCode, Warning } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { CodeInfo } from "@/lib/model";
import type { Ctx } from "./types";

const DOT = { added: "text-ok", removed: "text-bad", renamed: "text-muted", changed: "text-accent-ink" } as const;
const MARK = { added: "A", removed: "D", renamed: "R", changed: "M" } as const;

/** GitHub names each file of a PR by the hash of its path. */
async function anchor(prUrl: string, path: string) {
  try {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
    return `${prUrl}/files#diff-${[...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return `${prUrl}/files`;
  }
}

function Files({ paths, code, prUrl }: { paths: string[]; code: CodeInfo; prUrl?: string }) {
  const [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    if (prUrl) void Promise.all(paths.map(async (p) => [p, await anchor(prUrl, p)] as const)).then((x) => alive && setLinks(Object.fromEntries(x)));
    return () => {
      alive = false;
    };
  }, [paths, prUrl]);
  return (
    <ul className="grid gap-0.5 font-mono text-[12.5px]">
      {paths.map((p) => {
        const f = code.files.find((x) => x.path === p);
        const cut = p.lastIndexOf("/") + 1;
        const row = (
          <>
            {f && <span className={`w-3 shrink-0 font-semibold ${DOT[f.status]}`} title={f.status}>{MARK[f.status]}</span>}
            <span className="min-w-0 truncate" title={p}>
              <span className="text-ink">{p.slice(cut)}</span> <span className="text-muted">{p.slice(0, cut)}</span>
            </span>
            {f && (
              <span className="ml-auto shrink-0 tabular">
                <span className="text-ok">+{f.additions}</span> <span className="text-bad">−{f.deletions}</span>
              </span>
            )}
          </>
        );
        return (
          <li key={p}>
            {prUrl ? (
              <a href={links[p] ?? `${prUrl}/files`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-ink/5">
                {row}
                <ArrowSquareOut size={12} className="shrink-0 text-muted" aria-hidden />
              </a>
            ) : (
              <span className="flex items-center gap-2 px-2 py-1">{row}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The code behind one screen, folded: what a designer skips and a developer opens. */
export function ScreenCode({ ctx, screen }: { ctx: Ctx; screen: string }) {
  const [open, setOpen] = useState(false);
  const { code, prUrl } = ctx.data.review;
  const paths = code?.screens[screen];
  if (!code || !paths?.length) return null;
  return (
    <div className="mt-5 border-t border-line pt-2">
      <button className="flex min-h-9 items-center gap-2 text-sm text-muted hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CaretRight size={12} aria-hidden className={`transition-transform ${open ? "rotate-90" : ""}`} />
        <FileCode size={16} aria-hidden />
        {paths.length === 1 ? "1 file changed" : `${paths.length} files changed`}
      </button>
      {open && <Files paths={paths} code={code} prUrl={prUrl} />}
    </div>
  );
}

/** Screens the code edits and nobody photographed: what this review does not show. */
export function Missing({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const { code } = ctx.data.review;
  const edited = code?.missing.filter((m) => m.direct) ?? [];
  const reached = code?.missing.filter((m) => !m.direct) ?? [];
  if (!edited.length && !reached.length) return null;
  // Screenshots named nothing like the code: all it can say is what the code edits, not what is missing.
  const sure = Object.keys(code!.screens).length > 0;
  const alarm = sure && edited.length > 0;
  const names = (edited.length ? edited : reached).map((m) => m.name);
  return (
    <div className={`mt-4 rounded-lg px-3 py-2 text-sm ${alarm ? "bg-warnbg" : "bg-sunken"}`} data-testid="missing">
      <button className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        {alarm && <Warning size={16} className="shrink-0 text-warn" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold">{alarm ? `${edited.length} edited without a screenshot:` : edited.length ? `The code edits ${edited.length === 1 ? "1 screen" : `${edited.length} screens`}:` : `Could also affect ${reached.length}:`}</b> {names.join(", ")}
        </span>
        <CaretRight size={12} aria-hidden className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="mt-2 grid gap-3 pb-1">
          <Touched list={edited} ctx={ctx} />
          {edited.length > 0 && reached.length > 0 && <p className="px-2 font-semibold">Could also affect</p>}
          <Touched list={reached} ctx={ctx} />
        </div>
      )}
    </div>
  );
}

function Touched({ list, ctx }: { list: CodeInfo["missing"]; ctx: Ctx }) {
  const { code, prUrl } = ctx.data.review;
  return list.map((m) => (
    <div key={m.path}>
      <p className="px-2 font-medium" title={m.path}>
        {m.name}
      </p>
      <Files paths={m.files} code={code!} prUrl={prUrl} />
    </div>
  ));
}

/** A pull request with no screenshots yet: which screens it touches, and how to add them. */
export function NoShots({ ctx }: { ctx: Ctx }) {
  const { code } = ctx.data.review;
  const edited = code?.missing.filter((m) => m.direct) ?? [];
  const list = edited.length ? edited : (code?.missing ?? []);
  return (
    <section className="box px-5 py-5" data-testid="no-shots">
      <h2 className="text-lg font-semibold">No screenshots yet</h2>
      {list.length > 0 && (
        <>
          <p className="mt-1 text-[15px] text-muted">
            The code {edited.length ? "edits" : "reaches"} {list.length === 1 ? "this screen" : `these ${list.length} screens`}.
          </p>
          <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-4">
            {list.map((m) => (
              <li key={m.path} title={m.path}>
                <span className="block aspect-[9/14] rounded-xl border border-dashed border-field bg-sunken" aria-hidden />
                <span className="mt-2 block text-sm font-medium">{m.name}</span>
                <span className="text-xs text-muted">{m.files.length === 1 ? "1 file" : `${m.files.length} files`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {ctx.data.me.can.publish && (
        <pre className="mt-5 overflow-x-auto rounded-lg bg-sunken p-3 font-mono text-[13px] leading-relaxed">
          {`vistazo shot --before "${list[0]?.name ?? "Cart"}"   # on the old version\nvistazo shot "${list[0]?.name ?? "Cart"}"            # on this one\nvistazo pr ${ctx.data.review.pr?.number ?? ""}`}
        </pre>
      )}
    </section>
  );
}
