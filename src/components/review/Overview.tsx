"use client";
import { ChatCircle, CheckCircle, GitBranch, LockSimple, PencilSimple, UploadSimple, XCircle } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Ago, Avatar, CircuitList, CopyButton, PrLink } from "@/components/ui";
import { latestVerdicts, type Stage } from "@/lib/flow";
import { kitSize } from "@/lib/kit";
import type { Comment, Verdict } from "@/lib/model";
import { Item } from "./CommentList";
import { isPortrait, rk, serverResults, statusOf, useComparisons, useStablePairs, type Pair } from "./compare";
import { ChangeBadge, Thumb } from "./Shot";
import OpenApp, { waysToOpen } from "./OpenApp";
import { screenChecks } from "@/lib/checks";
import { TestPlan } from "./TestPlan";
import type { Ctx, ReviewData } from "./types";
import type { View } from "./Workspace";

export type Go = (tab: "review" | "versions", opts?: { view?: View; panel?: "kit" | "test" | "comments"; flow?: string }) => void;

const VERDICT = {
  approve: { text: "approved", Icon: CheckCircle, cls: "bg-ok text-okbg" },
  changes: { text: "requested changes on", Icon: XCircle, cls: "bg-warn text-warnbg" },
  comment: { text: "sent comments on", Icon: ChatCircle, cls: "bg-neutral text-ink" },
} as const;

type Ev =
  | { at: number; t: "version"; v: Ctx["data"]["versions"][number] }
  | { at: number; t: "verdict"; v: Verdict; n: number }
  | { at: number; t: "comment"; c: Comment }
  | { at: number; t: "closed"; who: string };

/**
 * Review overview, like the conversation of a PR: the description, what to test and
 * everything that happened (versions, comments, verdicts) in order. On the right,
 * what you need to find your way: next step, who reviews, how to open the app.
 */
export default function Overview({
  ctx,
  go,
  onEdit,
  onShare,
  onFinish,
  step,
  stage,
}: {
  ctx: Ctx;
  go: Go;
  onEdit?: () => void;
  onShare?: () => void;
  onFinish?: () => void;
  step: { text: string };
  stage: Stage;
}) {
  const { revision: r, review: rv, project: p, versions, comments, me, latest } = ctx.data;

  const events: Ev[] = [
    ...versions.map((v) => ({ at: v.createdAt, t: "version" as const, v })),
    ...versions.flatMap((v) => (v.verdicts ?? []).map((x) => ({ at: x.at, t: "verdict" as const, v: x, n: v.number }))),
    ...comments.map((c) => ({ at: c.createdAt, t: "comment" as const, c })),
    ...(rv.status === "closed" && rv.closedAt ? [{ at: rv.closedAt, t: "closed" as const, who: rv.closedBy?.name ?? "" }] : []),
  ].sort((a, b) => a.at - b.at);
  // The description already covers v1; it is not repeated in the activity.
  const first = versions.find((v) => v.number === 1);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,1fr)_296px]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
        <p className="rounded-xl border border-line bg-card px-4 py-3 text-sm lg:hidden">
          <span className="block text-xs font-semibold text-muted">Next step</span>
          {step.text}
        </p>
        <article className="box">
          <header className="box-head">
            <Avatar name={rv.author.name} size={22} />
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold">{rv.author.name}</b> <span className="text-muted">opened this review</span>{" "}
              <span className="text-muted">
                <Ago t={rv.createdAt} />
              </span>
              {first && first.publishedBy.via === "apikey" && <span className="chip ml-2 bg-neutral text-muted">with their agent</span>}
            </span>
            {onEdit && (
              <button className="btn btn-quiet btn-sm" onClick={onEdit}>
                <PencilSimple size={15} aria-hidden /> Edit
              </button>
            )}
          </header>
          <div className="px-4 py-4">
            {r.flows.length > 0 && <Glance ctx={ctx} go={go} />}
            <Clamp>{rv.purpose?.trim() || <span className="text-muted">No description.</span>}</Clamp>
            {r.summary?.trim() && r.summary.trim() !== rv.purpose?.trim() && (
              <p className="mt-4 flex max-w-[72ch] items-baseline gap-2 text-[15px] leading-relaxed">
                <span className="chip shrink-0 bg-accent-soft font-mono text-ink">v{r.number}</span>
                <span className="whitespace-pre-wrap">{r.summary}</span>
              </p>
            )}
          </div>
        </article>

        {((rv.testPlan?.length ?? 0) > 0 || p.checklist.length > 0 || screenChecks(ctx.data.revision).length > 0 || me.can.manage) && (
          <section className="box" aria-labelledby="o-test">
            <header className="box-head">
              <h2 id="o-test" className="font-semibold">
                What to test
              </h2>
            </header>
            <div className="px-4 py-3">
              <TestPlan ctx={ctx} go={go} thumbs={false} />
            </div>
          </section>
        )}

        <section aria-labelledby="o-act">
          <h2 id="o-act" className="sr-only">
            Activity
          </h2>
          <ol className="relative grid grid-cols-[minmax(0,1fr)] gap-4 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-line">
            {events.map((e, i) => {
              if (e.t === "version")
                return e.v.number === 1 ? null : (
                  <li key={i} className="relative flex gap-3 pl-0">
                    <Dot cls="bg-ink text-paper">
                      <UploadSimple size={14} weight="bold" aria-hidden />
                    </Dot>
                    <div className="min-w-0 flex-1 pt-1 text-sm">
                      <p>
                        <b className="font-semibold">{e.v.publishedBy.name}</b> <span className="text-muted">published</span>{" "}
                        <a href={`/r/${e.v.id}`} className="font-semibold hover:underline">
                          v{e.v.number}
                        </a>{" "}
                        <span className="text-muted">
                          <Ago t={e.at} />
                        </span>
                      </p>
                      <p className="mt-0.5 truncate">{e.v.title}</p>
                      <a href={`/r/${e.v.id}?review=changes`} className="mt-1 inline-block text-[13px] font-medium text-accent-ink hover:underline">
                        See what changed
                      </a>
                    </div>
                  </li>
                );
              if (e.t === "verdict") {
                const V = VERDICT[e.v.kind];
                return (
                  <li key={i} className="relative flex gap-3">
                    <Dot cls={V.cls}>
                      <V.Icon size={16} weight="fill" aria-hidden />
                    </Dot>
                    <div className="min-w-0 flex-1 pt-1 text-sm">
                      <p>
                        <b className="font-semibold">{e.v.author.name}</b>{" "}
                        <span className="text-muted">
                          {V.text} v{e.n}
                        </span>{" "}
                        <span className="text-muted">
                          <Ago t={e.at} />
                        </span>
                      </p>
                      {e.v.note && <p className="mt-1 whitespace-pre-wrap rounded-lg border border-line bg-card px-3 py-2">{e.v.note}</p>}
                    </div>
                  </li>
                );
              }
              if (e.t === "closed")
                return (
                  <li key={i} className="relative flex gap-3">
                    <Dot cls="bg-neutral text-muted">
                      <LockSimple size={14} weight="bold" aria-hidden />
                    </Dot>
                    <p className="pt-1 text-sm">
                      <b className="font-semibold">{e.who}</b> <span className="text-muted">closed this review</span>{" "}
                      <span className="text-muted">
                        <Ago t={e.at} />
                      </span>
                    </p>
                  </li>
                );
              return (
                <li key={i} className="relative flex gap-3">
                  <span className="relative z-10 mt-0.5">
                    <Avatar name={e.c.author.name} kind={e.c.author.kind} size={32} />
                  </span>
                  <ul className="min-w-0 flex-1">
                    <Item c={e.c} ctx={ctx} />
                  </ul>
                </li>
              );
            })}
          </ol>
        </section>

        {me.can.comment && <Composer ctx={ctx} onFinish={onFinish} />}
      </div>

      <aside className="grid content-start gap-0 text-sm lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
        <Side title="Next step" className="hidden lg:block">
          <p className="mb-3 text-[13px] leading-snug text-ink" data-testid="next-step">
            {step.text}
          </p>
          <CircuitList stage={stage} version={latest.number} />
        </Side>

        <Side title="Reviewers">
          <Reviewers ctx={ctx} />
        </Side>

        {waysToOpen(r).length > 0 && (
          <Side title="Open the app">
            <OpenApp revision={r} size="compact" />
          </Side>
        )}

        <Side
          title="Test kit"
          action={
            kitSize(rv.testKit) > 0 ? (
              <button className="font-medium text-accent-ink hover:underline" onClick={() => go("review", { panel: "kit" })}>
                View
              </button>
            ) : onEdit ? (
              <button className="font-medium text-accent-ink hover:underline" onClick={onEdit}>
                Add
              </button>
            ) : null
          }
        >
          <KitSummary ctx={ctx} />
        </Side>

        {(rv.branch || rv.prUrl) && (
          <Side title="Code">
            {rv.branch && (
              <p className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
                <GitBranch size={14} className="shrink-0" aria-hidden />
                <span className="truncate">{rv.branch}</span>
              </p>
            )}
            {rv.prUrl && (
              <p className="mt-1.5">
                <PrLink url={rv.prUrl} />
              </p>
            )}
            {rv.github && <GithubLine g={rv.github} />}
          </Side>
        )}

        {me.can.publish && (
          <Side
            title="Guests"
            action={
              onShare && (
                <button className="font-medium text-accent-ink hover:underline" onClick={onShare}>
                  Share
                </button>
              )
            }
          >
            <p className="text-[13px] text-muted">{ctx.data.shared ? "Someone else can review it." : "Nobody else can see it yet."}</p>
          </Side>
        )}

        {p.context?.trim() && (
          <Side title="About the app">
            <details className="text-[13px]">
              <summary className="cursor-pointer text-muted">Permanent context</summary>
              <p className="mt-2 whitespace-pre-wrap">{p.context}</p>
            </details>
          </Side>
        )}
      </aside>
    </div>
  );
}

/** Every screen of this version at a glance; with something to compare with, a badge says what changed. */
function Glance({ ctx, go }: { ctx: Ctx; go: Go }) {
  const { revision: r, previous, project } = ctx.data;
  const mobileApp = project.platform === "mobile";
  const base = r.base?.flows.length ? r.base : previous;
  const compared = useStablePairs(base, r, false);
  const known = useMemo(() => serverResults(r), [r]);
  const results = useComparisons(compared, known);
  const shots: Pair[] = base ? compared : r.flows.flatMap((f) => f.steps.map((s) => ({ flow: f.title, step: s.title, key: `${f.key}/${s.key}`, after: s.assets.find((a) => a.kind === "image") })));
  if (!shots.some((x) => x.after)) return null;
  return (
    <ol className="-mx-1 mb-4 flex gap-1 overflow-x-auto px-1 pb-1 pt-1.5" aria-label="Screens">
      {shots.map((x) => {
        const st = base ? statusOf(x, results) : null;
        const res = results[rk(x)];
        return (
          <li key={x.key} className="shrink-0">
            <button
              onClick={() => go("review", { view: base ? "changes" : "screens", flow: x.key })}
              title={x.step}
              aria-label={st ? `${x.step}: ${st}` : x.step}
              className={`relative block rounded-[26px] p-1.5 transition hover:bg-ink/5 ${st === "same" ? "opacity-60 hover:opacity-100" : ""}`}
            >
              <Thumb asset={x.after ?? x.before} portrait={isPortrait(x.after ?? x.before, mobileApp)} />
              {st && <ChangeBadge status={st} zones={res && !("error" in res) ? res.boxes.length : 0} className="absolute -right-0.5 -top-0.5" />}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Long descriptions: three lines, the rest on demand. */
function Clamp({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const long = typeof children === "string" && children.length > 280;
  return (
    <div className="max-w-[72ch] text-[15px] leading-relaxed">
      <div className={`whitespace-pre-wrap ${long && !open ? "line-clamp-3" : ""}`}>{children}</div>
      {long && (
        <button className="mt-1 text-sm font-medium text-accent-ink hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

function Dot({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-4 ring-paper ${cls}`}>{children}</span>;
}

function Side({ title, action, children, className = "" }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`border-b border-line py-4 first:pt-0 last:border-0 ${className}`}>
      <h3 className="side-title">
        {title}
        {action && <span className="text-[13px]">{action}</span>}
      </h3>
      {children}
    </section>
  );
}

function Reviewers({ ctx }: { ctx: Ctx }) {
  const { latest, comments, review } = ctx.data;
  const vs = latestVerdicts(latest.verdicts);
  const seen = new Set(vs.map((v) => `${v.author.kind}:${v.author.name}`));
  const others = [...new Map(comments.filter((c) => c.author.name !== review.author.name).map((c) => [`${c.author.kind}:${c.author.name}`, c.author])).entries()]
    .filter(([k]) => !seen.has(k))
    .map(([, a]) => a);
  if (!vs.length && !others.length) return <p className="text-[13px] text-muted">Nobody has reviewed v{latest.number} yet.</p>;
  return (
    <ul className="grid gap-2">
      {vs.map((v, i) => {
        const V = VERDICT[v.kind];
        return (
          <li key={i} className="flex items-center gap-2">
            <Avatar name={v.author.name} kind={v.author.kind} size={22} />
            <span className="min-w-0 flex-1 truncate">{v.author.name}</span>
            <span title={`${V.text} v${latest.number}`} className={v.kind === "approve" ? "text-ok" : v.kind === "changes" ? "text-warn" : "text-muted"}>
              <V.Icon size={18} weight="fill" aria-label={V.text} />
            </span>
          </li>
        );
      })}
      {others.map((a, i) => (
        <li key={`o${i}`} className="flex items-center gap-2">
          <Avatar name={a.name} kind={a.kind} size={22} />
          <span className="min-w-0 flex-1 truncate">{a.name}</span>
          <span className="text-xs text-muted">{a.kind === "guest" ? "guest, commented" : "commented"}</span>
        </li>
      ))}
    </ul>
  );
}

function KitSummary({ ctx }: { ctx: Ctx }) {
  const rv = ctx.data.review;
  const n = kitSize(rv.testKit);
  const notes = rv.testData?.trim();
  if (!n && !notes) return <p className="text-[13px] text-muted">No test data.</p>;
  return (
    <div className="grid gap-2">
      {n > 0 && (
        <p className="text-[13px]">
          {n} {n === 1 ? "label" : "labels"}
          {rv.testKit!.pages.length > 1 ? ` on ${rv.testKit!.pages.length} pages` : ""}: users, codes and whatever else you need, each with its QR.
        </p>
      )}
      {notes && (
        <div className="rounded-lg bg-sunken px-2.5 py-2">
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{notes}</pre>
          <div className="mt-1.5">
            <CopyButton text={notes} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Comment box at the end of the conversation (like in a PR). */
function Composer({ ctx, onFinish }: { ctx: Ctx; onFinish?: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const me = ctx.data.me;
  return (
    <form
      className="flex gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!body.trim()) return;
        setBusy(true);
        try {
          await ctx.addComment({ type: "general" }, body);
          setBody("");
        } finally {
          setBusy(false);
        }
      }}
    >
      <span className="mt-1 hidden sm:block">
        <Avatar name={me.name} kind={me.kind} size={32} />
      </span>
      <div className="box min-w-0 flex-1">
        <label htmlFor="o-comment" className="sr-only">
          Comment
        </label>
        <textarea
          id="o-comment"
          className="block min-h-24 w-full resize-y bg-transparent px-4 py-3 text-sm outline-none placeholder:text-muted"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Leave a general comment. To point at something specific, mark it in Review."
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }}
        />
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-sunken/40 px-3 py-2">
          {onFinish && (
            <button type="button" className="btn btn-sm" onClick={onFinish}>
              Finish review
            </button>
          )}
          <button className="btn btn-strong btn-sm" disabled={busy || !body.trim()}>
            Comment
          </button>
        </div>
      </div>
    </form>
  );
}

const CHECK = {
  success: { t: "Check passing", c: "text-ok" },
  failure: { t: "Check failing", c: "text-bad" },
  pending: { t: "Check pending", c: "text-warn" },
} as const;

/** What Vistazo last wrote on GitHub (PR comment and vistazo/review check). */
function GithubLine({ g }: { g: NonNullable<ReviewData["review"]["github"]> }) {
  if (g.error)
    return (
      <p className="mt-1.5 text-[13px] text-bad" title={g.error}>
        GitHub could not be updated. <span className="text-muted">{g.error}</span>
      </p>
    );
  const c = g.state ? CHECK[g.state] : null;
  return (
    <p className="mt-1.5 text-[13px] text-muted">
      {c && <span className={`font-medium ${c.c}`}>{c.t}</span>}
      {c && " · "}
      {g.commentId ? "PR comment up to date" : g.prNumber ? "On the PR" : "No PR found for this branch yet"}
      {", "}
      <Ago t={g.syncedAt} />
    </p>
  );
}
