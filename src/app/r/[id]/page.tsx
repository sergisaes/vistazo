"use client";
import { ChatsCircle, Check, GithubLogo, Images, LockSimple, LockSimpleOpen, PencilSimple, Plus, Robot, ShareNetwork, Stack } from "@phosphor-icons/react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import TopBar, { Crumb } from "@/components/TopBar";
import { EditDialog, FinishDialog, ShareDialog } from "@/components/review/Dialogs";
import FeedbackPanel from "@/components/review/FeedbackPanel";
import Overview, { type Go } from "@/components/review/Overview";
import Versions, { VersionSwitch } from "@/components/review/Versions";
import type { Ctx, ReviewData } from "@/components/review/types";
import Workspace, { type Panel, type View } from "@/components/review/Workspace";
import { Avatar, ErrorNote, MoreMenu, StateLabel, plainTitle, prNumber } from "@/components/ui";
import { api, devLogin } from "@/lib/client";
import { latestVerdicts, nextStep, stageLabel, stageOf, type Action } from "@/lib/flow";
import type { Anchor, Comment } from "@/lib/model";

type Dialog = "feedback" | "share" | "edit" | "finish" | "approve" | "changes" | null;
type Tab = { tab: "overview" | "review" | "versions"; view: View; panel: Panel | null; flow: string | null; auto?: boolean };

function readTab(): Tab {
  // No tab in the link: open where the review starts (what changed, if anything can be compared).
  const base: Tab = { tab: "overview", view: "screens", panel: null, flow: null, auto: true };
  if (typeof location === "undefined") return base;
  const q = new URLSearchParams(location.search);
  // Old Spanish links (?revisar=capturas|vivo|cambios, ?versiones, flujo) still work.
  const legacy: Record<string, View> = { capturas: "screens", vivo: "live", cambios: "changes" };
  const raw = q.get("review") ?? q.get("revisar");
  const v = raw === null ? null : (legacy[raw] ?? raw);
  const panel = q.get("panel");
  if (v !== null)
    return {
      tab: "review",
      view: v === "live" || v === "changes" || v === "before" ? v : "screens",
      panel: panel === "kit" || panel === "test" || panel === "comments" ? panel : null,
      flow: q.get("flow") ?? q.get("flujo"),
    };
  if (q.has("versions") || q.has("versiones")) return { ...base, tab: "versions", auto: false };
  if (q.has("overview")) return { ...base, auto: false };
  return base;
}


/** Each version is its own page: its view comes from the link, not from the version before. */
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <ReviewPage key={id} id={id} />;
}

function ReviewPage({ id }: { id: string }) {
  const router = useRouter();
  const [data, setData] = useState<ReviewData | null>(null);
  const [err, setErr] = useState("");
  const [focus, setFocus] = useState<string | null>(() => (typeof location !== "undefined" ? (location.hash.match(/^#c-(.+)/)?.[1] ?? null) : null));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [tab, setTab] = useState<Tab>(readTab);
  const [msg, setMsg] = useState("");

  const load = useCallback(
    () =>
      api<ReviewData>(`/api/revisions/${id}`)
        .then(setData)
        .catch(async (e: Error & { status?: number }) => {
          if (e.status === 401 && (await devLogin())) return location.reload();
          setErr(e.status === 401 ? "Sign in, or open the guest link you were sent." : e.message);
        }),
    [id],
  );

  // Tab and view live in the URL, so they can be shared and the back button works.
  useEffect(() => {
    load();
    const sync = () => setTab(readTab());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [load]);

  const navigate = useCallback((t: Tab) => {
    const u = new URL(location.href);
    for (const k of ["review", "versions", "overview", "panel", "flow", "revisar", "versiones", "flujo"]) u.searchParams.delete(k);
    if (t.tab === "review") {
      u.searchParams.set("review", t.view);
      if (t.panel) u.searchParams.set("panel", t.panel);
      if (t.flow) u.searchParams.set("flow", t.flow);
    }
    if (t.tab === "versions") u.searchParams.set("versions", "");
    if (t.tab === "overview") u.searchParams.set("overview", "");
    history.pushState(null, "", u.toString().replace(/(versions|overview)=/, "$1"));
    setTab({ ...t, auto: false });
    window.scrollTo({ top: 0 });
  }, []);

  const order = useMemo(() => new Map(data?.history.map((c, i) => [c.id, i + 1])), [data]);
  const ctx: Ctx | null = data
    ? {
        data,
        focus,
        setFocus,
        reload: load,
        numberOf: (c: Comment) => order.get(c.id) ?? 0,
        addComment: async (anchor: Anchor, body: string, on = id) => {
          const r = await api<{ comment: Comment }>(`/api/revisions/${on}/comments`, { method: "POST", json: { anchor, body } });
          await load();
          setFocus(r.comment.id);
        },
      }
    : null;

  if (err)
    return (
      <>
        <TopBar />
        <main className="mx-auto max-w-md px-4 py-16">
          <ErrorNote>{err}</ErrorNote>
        </main>
      </>
    );
  if (!data || !ctx)
    return (
      <>
        <TopBar />
        <div className="mx-auto grid max-w-[80rem] gap-4 px-4 py-8" aria-busy="true" aria-label="Loading review">
          <div className="h-10 w-2/3 animate-pulse rounded-lg bg-sunken" />
          <div className="h-6 w-1/3 animate-pulse rounded-lg bg-sunken" />
          <div className="mt-6 h-64 animate-pulse rounded-xl bg-sunken" />
        </div>
      </>
    );

  const { revision: r, review: rv, project: p, me, latest } = data;
  // Where reviewing starts: what changed, when there is something to compare with.
  const hasShots = r.flows.some((f) => f.steps.some((x) => x.assets.length));
  const comparable = !!r.base?.flows.length || !!data.previous || (!hasShots && !r.liveUrl && !!rv.code);
  const startView: View = comparable ? "changes" : r.flows.length ? "screens" : "live";
  // The design lives elsewhere (an artifact, Figma…): there are no screens to show here.
  const linkOnly = !hasShots && !r.base?.flows.length && !rv.code && !!data.versions[0].links.length;
  // A design with rounds opens on how it got here; a first version, on what it changes.
  const shown: Tab = tab.auto ? ((data.versions.length > 1 && latest.id === r.id) || linkOnly ? { ...tab, tab: "versions" } : comparable ? { ...tab, tab: "review", view: "changes" } : tab) : tab;
  const isLatest = latest.id === r.id;
  const stageInput = { status: rv.status, version: latest.number, verdicts: latest.verdicts, openComments: latest.openComments, openHere: latest.openHere };
  const stage = stageOf(stageInput);
  const label = stageLabel(stage, stageInput);
  const submitted = latestVerdicts(latest.verdicts).some((v) => v.author.kind === me.kind && v.author.id === me.id);
  const step = nextStep(stage, latest.number, {
    isAuthor: me.isAuthor,
    isGuest: me.kind === "guest",
    canVerdict: me.can.approve && me.kind === "user" && !me.isAuthor,
    canPublish: me.can.publish,
    submitted,
    shared: data.shared,
  });
  const canFinish = me.can.comment && !me.isAuthor && r.flows.length + r.previews.length + (r.liveUrl ? 1 : 0) > 0;
  // Nothing to look at yet, nothing to approve.
  const empty = !r.liveUrl && !r.previews.length && !r.flows.some((f) => f.steps.some((x) => x.assets.length));
  const canVerdict = me.can.approve && me.kind === "user" && !me.isAuthor && isLatest && !empty;
  const team = me.can.publish;
  ctx.finish = canFinish || canVerdict ? { verdict: canVerdict, open: setDialog } : undefined;
  const pr = rv.pr;
  // The screenshots are of one commit and the PR moved on.
  const behind = isLatest && !!pr?.sha && !!r.meta?.commit && hasShots && !pr.sha.startsWith(r.meta.commit) && !r.meta.commit.startsWith(pr.sha);
  const go: Go = (t, o) => navigate({ tab: t, view: o?.view ?? "screens", panel: o?.panel ?? null, flow: o?.flow ?? null });

  const act = async (a: Action) => {
    setMsg("");
    if (a === "review") go("review", { view: startView });
    else if (a === "diff") go("review", { view: data.previous ? "changes" : "screens" });
    else if (a === "feedback") setDialog("feedback");
    else if (a === "share") setDialog("share");
    else if (a === "close")
      try {
        await api(`/api/reviews/${rv.id}`, { method: "PATCH", json: { status: "closed" } });
        await load();
      } catch (e) {
        setMsg((e as Error).message);
      }
    else if (a === "publish") router.push(`/p/${p.id}/new?revision=${rv.id}`);
  };

  // On the Review tab, the main action for a reviewer is to finish; elsewhere, the next step.
  const primary =
    shown.tab === "review" && canFinish
      ? { label: "Finish review", on: () => setDialog("finish"), testid: "finish" }
      : step.primary
        ? { label: step.primary.label, on: () => act(step.primary!.action), testid: "primary-action" }
        : null;
  const screens = r.flows.reduce((n, f) => n + f.steps.length, 0);
  const openCount = data.comments.filter((c) => c.status === "open").length;

  return (
    <>
      <TopBar>
        {me.kind === "user" ? <Crumb href={`/p/${p.id}`}>{p.name}</Crumb> : <Crumb>{p.name}</Crumb>}
        <Crumb>{plainTitle(rv)}</Crumb>
      </TopBar>

      <header className="border-b border-line bg-card">
        <div className={`mx-auto w-full px-4 pt-4 max-w-[100rem]`}>
          <div className="flex flex-col gap-4 md:flex-row md:items-start">
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance">{plainTitle(rv)}</h1>
              {rv.purpose?.trim() && <p className="mt-2 line-clamp-3 max-w-[90ch] text-base leading-snug text-muted">{rv.purpose.trim()}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm text-muted">
                <StateLabel stage={stage} label={label} />
                <span className="inline-flex items-center gap-1.5">
                  <Avatar name={rv.author.name} size={18} />
                  <b className="font-medium text-ink">{rv.author.name}</b>
                </span>
                {rv.prUrl && (
                  <a href={rv.prUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink hover:underline" data-testid="open-pr">
                    <GithubLogo size={16} aria-hidden /> {prNumber(rv.prUrl) ? `PR #${prNumber(rv.prUrl)}` : "Pull request"}
                    {pr && (pr.state !== "open" || pr.draft) && `, ${pr.state === "open" ? "draft" : pr.state}`}
                  </a>
                )}
                {behind && <span className="chip bg-warnbg text-warn" title="The pull request has commits these screenshots do not show">New commits since these screenshots</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canVerdict && (
                <>
                  <button className="btn min-h-10" onClick={() => setDialog("changes")} data-testid="request-changes">
                    Request changes
                  </button>
                  <button className="btn btn-primary min-h-10 px-4" onClick={() => setDialog("approve")} data-testid="approve">
                    <Check size={16} weight="bold" aria-hidden /> Approve
                  </button>
                </>
              )}
              {primary && !((canVerdict || linkOnly) && (primary.testid === "finish" || ["review", "diff"].includes(step.primary?.action ?? ""))) && (
                <button className="btn btn-primary min-h-10 px-4 text-base" onClick={primary.on} data-testid={primary.testid}>
                  {primary.label}
                </button>
              )}
              {shown.tab !== "review" && canFinish && step.primary?.action !== "review" && step.primary?.action !== "diff" && (
                <button className="btn min-h-10" onClick={() => setDialog("finish")} data-testid={primary ? undefined : "finish"}>
                  Finish review
                </button>
              )}
              {team && step.primary?.action !== "feedback" && (
                <button className="btn min-h-10" onClick={() => setDialog("feedback")}>
                  <Robot size={16} aria-hidden /> Feedback<span className="max-sm:sr-only"> for your agent</span>
                </button>
              )}
              <MoreMenu
                items={[
                  team && step.primary?.action !== "share" && { label: "Share with guests", icon: <ShareNetwork size={16} aria-hidden />, on: () => setDialog("share") },
                  team && { label: "Publish new version", icon: <Plus size={16} aria-hidden />, on: () => act("publish") },
                  team && { label: "Edit and test kit", icon: <PencilSimple size={16} aria-hidden />, on: () => setDialog("edit") },
                  team && rv.status === "open" && step.primary?.action !== "close" && { label: "Close", icon: <LockSimple size={16} aria-hidden />, on: () => act("close") },
                  team &&
                    rv.status === "closed" && {
                      label: "Reopen",
                      icon: <LockSimpleOpen size={16} aria-hidden />,
                      on: async () => (await api(`/api/reviews/${rv.id}`, { method: "PATCH", json: { status: "open" } }), load()),
                    },
                ]}
              />
            </div>
          </div>
          {msg && (
            <div className="mt-3">
              <ErrorNote>{msg}</ErrorNote>
            </div>
          )}
          <nav className="tabs mt-3" role="tablist" aria-label="Review sections">
            <button role="tab" aria-selected={shown.tab === "versions"} onClick={() => navigate({ ...shown, tab: "versions" })} data-testid="tab-versions">
              <Stack size={20} aria-hidden /> Versions <span className="count">{data.versions.length}</span>
            </button>
            {!linkOnly && <button role="tab" aria-selected={shown.tab === "review"} onClick={() => go("review", { view: startView })} data-testid="tab-revisar">
              <Images size={20} aria-hidden /> Screens {screens > 0 && <span className="count">{screens}</span>}
            </button>}
            <button role="tab" aria-selected={shown.tab === "overview"} onClick={() => navigate({ ...shown, tab: "overview" })}>
              <ChatsCircle size={20} aria-hidden /> Details {openCount > 0 && <span className="count">{openCount}</span>}
            </button>
          </nav>
        </div>
      </header>

      {shown.tab === "review" && data.versions.length > 1 && (
        <div className="mx-auto w-full max-w-[100rem] px-4 pt-5">
          <VersionSwitch ctx={ctx} view={shown.view} />
          {r.summary?.trim() && r.summary.trim() !== rv.purpose?.trim() && <p className="mt-2 max-w-[80ch] text-base">{r.summary}</p>}
        </div>
      )}
      {shown.tab === "review" ? (
        <Workspace ctx={ctx} view={shown.view} setView={(v, flow) => navigate({ ...shown, view: v, flow: flow ?? null })} panel={shown.panel} flow={shown.flow} key={`${shown.panel}-${shown.flow}`} />
      ) : (
        <main className={`mx-auto w-full px-4 pb-20 pt-8 ${shown.tab === "versions" ? "max-w-[100rem]" : "max-w-[80rem]"}`}>
          {shown.tab === "overview" ? (
            <Overview
              ctx={ctx}
              go={go}
              step={step}
              stage={stage}
              onEdit={team ? () => setDialog("edit") : undefined}
              onShare={team ? () => setDialog("share") : undefined}
              onFinish={canFinish ? () => setDialog("finish") : undefined}
            />
          ) : (
            <Versions ctx={ctx} stage={stage} stageLabel={label} onSee={() => go("review", { view: startView })} />
          )}
        </main>
      )}

      <FeedbackPanel open={dialog === "feedback"} revisionId={latest.id} onClose={() => setDialog(null)} />
      <ShareDialog open={dialog === "share"} ctx={ctx} onClose={() => (setDialog(null), load())} />
      <EditDialog open={dialog === "edit"} ctx={ctx} onClose={() => (setDialog(null), load())} />
      <FinishDialog
        key={dialog ?? "none"}
        initial={dialog === "changes" ? "changes" : dialog === "approve" ? "approve" : undefined}
        open={dialog === "finish" || dialog === "approve" || dialog === "changes"}
        ctx={ctx}
        onClose={() => setDialog(null)}
        onDone={async () => {
          setDialog(null);
          await load();
          navigate({ ...shown, tab: "overview" });
        }}
      />
    </>
  );
}
