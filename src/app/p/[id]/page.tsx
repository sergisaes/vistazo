"use client";
import { ArrowSquareOut, ChatCircle, GearSix, GitBranch, GithubLogo, ImageBroken, Images, MagnifyingGlass, Plus, Pulse } from "@phosphor-icons/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import TopBar, { Crumb } from "@/components/TopBar";
import { Ago, AppMark, Avatar, CopyButton, ErrorNote, PrLink, StateLabel, plainTitle, plural } from "@/components/ui";
import { KindIcon } from "@/components/review/Kit";
import Integrations from "@/components/Integrations";
import { DEFAULT_KINDS, KIND_COLORS, KIND_ICONS, type KindDef } from "@/lib/kit";
import { api, fileUrl, fmtDate } from "@/lib/client";
import { conceptTitle } from "@/lib/evolution";
import type { ReviewSummary } from "@/lib/revisions";

type Check = { id?: string; title: string; description?: string; flowKey?: string };
type Data = {
  project: { id: string; name: string; context: string; checklist: Check[]; platform: string | null; kinds: KindDef[]; repo: string | null; baseBranch: string | null; loose: boolean };
  baselines: { branch: string; screens: number; updatedAt: number }[];
  members: { id: string; name: string; email: string; role: string }[];
  reviews: ReviewSummary[];
  me: { id?: string; role: string; can: Record<string, boolean> };
};

const ROLE: Record<string, string> = { owner: "Owner", editor: "Editor", reviewer: "Reviewer" };

type Tab = "reviews" | "activity" | "settings";
const HASH: Record<Tab, string> = { reviews: "", activity: "#activity", settings: "#settings" };
const PLATFORM: Record<string, string> = { web: "Web", mobile: "Mobile app", desktop: "Desktop", other: "Other" };

export default function AppPage() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>("reviews");
  const [err, setErr] = useState("");
  const load = useCallback(
    () =>
      api<Data>(`/api/projects/${id}`)
        .then(setD)
        .catch((e) => (e.status === 401 ? (location.href = "/") : setErr(e.message))),
    [id],
  );
  useEffect(() => {
    // The tab comes from the hash after loading (the server has no hash, so hydration doesn't mismatch).
    load().then(() => setTab(["#settings", "#ajustes"].includes(location.hash) ? "settings" : ["#activity", "#actividad"].includes(location.hash) ? "activity" : "reviews"));
  }, [load]);

  if (err)
    return (
      <>
        <TopBar />
        <main className="mx-auto max-w-md px-4 py-16">
          <ErrorNote>{err}</ErrorNote>
        </main>
      </>
    );

  const open = d?.reviews.filter((r) => r.status === "open" && !r.waiting).length ?? 0;

  return (
    <>
      <TopBar>
        <Crumb>{d?.project.name ?? "…"}</Crumb>
      </TopBar>
      <header className="border-b border-line bg-card">
        <div className="mx-auto w-full max-w-[80rem] px-4 pt-7">
          {!d ? (
            <div className="h-24 animate-pulse rounded-xl bg-sunken" />
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-3">
                    <AppMark name={d.project.name} />
                    <h1 className="text-2xl font-semibold leading-tight tracking-tight">{d.project.name}</h1>
                    {d.project.platform && <span className="chip border border-line text-muted">{PLATFORM[d.project.platform]}</span>}
                  </div>
                  <RepoLine d={d} />
                  {d.project.context && <p className="mt-2 line-clamp-2 max-w-[72ch] text-base text-muted">{d.project.context}</p>}
                </div>
                {d.me.can.publish && (
                  <Link href={`/p/${id}/new`} className="btn btn-primary min-h-10">
                    <Plus size={16} weight="bold" aria-hidden /> New concept
                  </Link>
                )}
              </div>
            </>
          )}
          <nav className="tabs mt-4" role="tablist" aria-label="App sections">
            {(
              [
                ["reviews", "Concepts", <Images key="r" size={17} aria-hidden />, open],
                ["activity", "Activity", <Pulse key="a" size={17} aria-hidden />, null],
                ["settings", "Settings", <GearSix key="s" size={17} aria-hidden />, null],
              ] as const
            ).map(([k, l, icon, n]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => {
                  setTab(k);
                  history.replaceState(null, "", HASH[k] || location.pathname);
                }}
              >
                {icon}
                {l}
                {!!n && <span className="count">{n}</span>}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[80rem] px-4 py-6">
        {!d ? (
          <div className="h-40 animate-pulse rounded-xl bg-sunken" />
        ) : tab === "reviews" ? (
          <Reviews d={d} />
        ) : tab === "activity" ? (
          <ActivityFeed pid={d.project.id} />
        ) : (
          <Settings d={d} reload={load} />
        )}
      </main>
    </>
  );
}

/** The repo and the branch PRs are compared with: what "project" means here. */
function RepoLine({ d }: { d: Data }) {
  const p = d.project;
  if (p.loose) return null;
  const base = d.baselines.find((b) => b.branch === p.baseBranch) ?? (d.baselines.length === 1 ? d.baselines[0] : null);
  if (!p.repo && !base) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
      {p.repo && (
        <a href={`https://github.com/${p.repo}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-mono text-sm hover:text-ink">
          <GithubLogo size={15} aria-hidden />
          {p.repo}
        </a>
      )}
      {base && (
        <span className="inline-flex items-center gap-1.5" title={`Every PR is compared with ${base.branch} on its own`}>
          <GitBranch size={15} aria-hidden />
          <span className="font-mono text-sm text-ink">{base.branch}</span>
          <span className="tabular">· {plural(base.screens, "screen", "screens")}</span>
        </span>
      )}
    </p>
  );
}

function Reviews({ d }: { d: Data }) {
  const [show, setShow] = useState<"open" | "waiting" | "closed">("open");
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState("");
  const bucket = (r: ReviewSummary) => (r.status === "closed" ? "closed" : r.waiting ? "waiting" : "open");
  const counts = { open: 0, waiting: 0, closed: 0 };
  for (const r of d.reviews) counts[bucket(r)]++;
  const myTurn = (r: ReviewSummary) =>
    r.author.id === d.me.id ? ["changes", "feedback", "approved"].includes(r.stage) : r.stage !== "closed" && !r.submittedBy.includes(d.me.id ?? "");
  const needle = q.trim().toLowerCase();
  const list = d.reviews.filter(
    (r) => bucket(r) === show && (!mine || myTurn(r)) && (!needle || `${r.title} #${r.number} ${r.branch ?? ""} ${r.author.name}`.toLowerCase().includes(needle)),
  );

  return (
    <section aria-label="Concepts">
      <div className="mb-6 flex flex-wrap items-center gap-3">
      <div className="segmented" role="group" aria-label="Show">
        {(["open", "closed", ...(counts.waiting ? (["waiting"] as const) : [])] as const).map((k) => (
          <button key={k} onClick={() => setShow(k)} aria-pressed={show === k}>
            {k === "open" ? "Concepts" : k === "waiting" ? "PRs with no design yet" : "Closed"} <span className="tabular">{counts[k]}</span>
          </button>
        ))}
      </div>
        <div className="relative ml-auto min-w-0 flex-1 sm:max-w-sm">
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search concepts" aria-label="Search concepts" />
        </div>
        <button className={`btn ${mine ? "border-accent bg-accent-soft text-accent-ink" : ""}`} aria-pressed={mine} onClick={() => setMine((v) => !v)}>
          My turn
        </button>
      </div>
      {list.length === 0 ? (
        <ul className="box">
          {list.length === 0 && (
            <li className="px-5 py-14 text-center text-base text-muted">
              {d.reviews.length === 0
                ? "No concepts yet. Publish the first version from your agent (vistazo publish --concept --design) or with \"New concept\"."
                : mine
                  ? "Nothing is waiting on you here right now."
                  : needle
                    ? "Nothing matches your search."
                    : show !== "closed"
                      ? "No open concepts."
                      : "No closed concepts."}
            </li>
          )}
        </ul>
      ) : null}
      {show === "waiting" ? (
        <ul className="box divide-y divide-line">
          {list.map((r) => (
            <li key={r.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 hover:bg-sunken/50">
              <Link href={`/r/${r.latestRevisionId}`} className="min-w-0 flex-1 text-base font-medium after:absolute after:inset-0 hover:text-accent-ink">
                {plainTitle(r)}
              </Link>
              {!!r.missing && <span className="chip bg-warnbg text-warn">{plural(r.missing, "screen", "screens")} to photograph</span>}
              {r.prUrl && (
                <span className="relative z-10 text-sm">
                  <PrLink url={r.prUrl} />
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start gap-5">
          {list.map((r) => (
            <Concept key={r.id} r={r} mobileApp={d.project.platform === "mobile"} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A concept: what it looks like, how many versions it has been through and how it stands. */
function Concept({ r, mobileApp }: { r: ReviewSummary; mobileApp: boolean }) {
  const portrait = r.thumbs[0]?.portrait ?? mobileApp;
  // The latest versions fit in one line; the ones before are a number.
  const from = Math.max(1, r.version - 4);
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-card transition-colors hover:border-field" data-testid="concept">
      {(r.thumbs.length > 0 || !r.links.length) && <span className={`flex justify-center gap-3 overflow-hidden bg-neutral px-4 ${r.thumbs.length ? "h-56 items-start pt-5" : "h-24 items-center"}`} aria-hidden>
        {r.thumbs.slice(0, portrait ? 3 : 1).map((t) => (
          <span key={t.pathname} className={`overflow-hidden rounded-xl border-[3px] border-[#16171b] bg-white ${portrait ? "w-24 shrink" : "w-full"}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={fileUrl(t.pathname)} alt="" loading="lazy" className="block h-auto w-full" />
          </span>
        ))}
        {!r.thumbs.length && <ImageBroken size={36} className="text-muted" />}
      </span>}
      <div className="flex flex-1 flex-col p-4">
        <Link href={`/r/${r.latestRevisionId}`} className="text-base font-semibold leading-snug after:absolute after:inset-0 group-hover:text-accent-ink">
          {plainTitle(r)}
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label={plural(r.version, "version", "versions")}>
          {from > 1 && <span className="text-sm text-muted">+{from - 1}</span>}
          {Array.from({ length: r.version - from + 1 }, (_, i) => from + i).map((n) => (
            <span key={n} className={`rounded-md px-1.5 py-0.5 text-sm font-semibold tabular ${n === r.version ? "bg-accent text-on-accent" : "bg-neutral text-muted"}`}>
              v{n}
            </span>
          ))}
          <span className="ml-auto">
            <StateLabel stage={r.stage} label={r.stageLabel} />
          </span>
        </div>
        {r.links.length > 0 && (
          <a href={r.links[0].url} target="_blank" rel="noopener noreferrer" className="btn relative z-10 mt-3 w-full" data-testid="open-design">
            Open v{r.version} <ArrowSquareOut size={15} aria-hidden />
          </a>
        )}
        <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-xs text-muted">
          <span>
            {r.author.name}, <Ago t={r.updatedAt} />
          </span>
          {r.screens > 0 && <span className="tabular">{plural(r.screens, "screen", "screens")}</span>}
          {r.open > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-ink">
              <ChatCircle size={18} aria-hidden /> {plural(r.open, "open comment", "open comments")}
            </span>
          )}
          {r.prUrl && (
            <span className="relative z-10 ml-auto">
              <PrLink url={r.prUrl} />
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

type Act = {
  at: number;
  type: "published" | "approve" | "changes" | "comment" | "commented" | "resolved" | "closed";
  who: { kind: string; name: string };
  review: { id: string; number: number; title: string };
  revisionId: string;
  version?: number;
  text?: string;
};
const ACT: Record<Act["type"], string> = {
  published: "published",
  approve: "approved",
  changes: "requested changes on",
  comment: "finished reviewing",
  commented: "commented on",
  resolved: "resolved a comment on",
  closed: "closed",
};

function ActivityFeed({ pid }: { pid: string }) {
  const [list, setList] = useState<Act[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ activity: Act[] }>(`/api/projects/${pid}/activity`)
      .then((r) => setList(r.activity))
      .catch((e) => setErr(e.message));
  }, [pid]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!list) return <div className="h-40 animate-pulse rounded-xl bg-sunken" />;
  if (!list.length) return <p className="py-12 text-center text-sm text-muted">Nothing has happened yet.</p>;
  // Grouped by day, newest first.
  const days = new Map<string, Act[]>();
  for (const a of list) {
    const k = new Date(a.at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    days.set(k, [...(days.get(k) ?? []), a]);
  }
  return (
    <div className="grid max-w-[60rem] grid-cols-[minmax(0,1fr)] gap-6">
      {[...days.entries()].map(([day, items]) => (
        <section key={day}>
          <h2 className="mb-2 text-xs font-semibold text-muted first-letter:uppercase">{day}</h2>
          <ul className="box divide-y divide-line">
            {items.map((a, i) => (
              <li key={i} className="flex gap-3 px-4 py-3 text-sm">
                <Avatar name={a.who.name} kind={a.who.kind} size={24} />
                <div className="min-w-0 flex-1">
                  <p>
                    <b className="font-semibold">{a.who.name}</b> <span className="text-muted">{ACT[a.type]}</span>{" "}
                    {a.type === "published" || a.type === "approve" || a.type === "changes" || a.type === "comment" ? <span className="text-muted">v{a.version} of </span> : null}
                    <Link href={`/r/${a.revisionId}`} className="font-medium hover:underline">
                      {conceptTitle(a.review.title)}
                    </Link>
                  </p>
                  {a.text && <p className="mt-0.5 truncate text-muted">{a.text}</p>}
                </div>
                <span className="shrink-0 text-xs text-muted">
                  <Ago t={a.at} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ---------- Settings: everything that is not reviewing, kept in the background ----------

type Link_ = { id: string; label: string; revoked: boolean; active: boolean; createdAt: number; expiresAt?: number; review: { number: number; title: string } | null };
type Key = { id: string; label: string; prefix: string; revoked: boolean; createdAt: number };

function Settings({ d, reload }: { d: Data; reload: () => void }) {
  const pid = d.project.id;
  const can = d.me.can.publish;
  const [context, setContext] = useState(d.project.context);
  const [items, setItems] = useState<Check[]>(d.project.checklist);
  const [platform, setPlatform] = useState(d.project.platform ?? "web");
  const [repo, setRepo] = useState(d.project.repo ?? "");
  const [baseBranch, setBaseBranch] = useState(d.project.baseBranch ?? "");
  const [kinds, setKinds] = useState<KindDef[]>(d.project.kinds ?? []);
  const [saved, setSaved] = useState("");
  const [links, setLinks] = useState<Link_[]>([]);
  const [keys, setKeys] = useState<Key[]>([]);
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState("");
  const [showRevoked, setShowRevoked] = useState(false);

  const loadAccess = useCallback(
    () =>
      Promise.all([
        d.me.can.publish ? api(`/api/projects/${pid}/links`).then((r) => setLinks(r.links)) : null,
        d.me.can.manage ? api(`/api/projects/${pid}/keys`).then((r) => setKeys(r.keys)) : null,
      ]).catch((e) => setMsg(e.message)),
    [pid, d.me.can.publish, d.me.can.manage],
  );
  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const run = async (fn: () => Promise<unknown>) => {
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  async function save() {
    await run(async () => {
      await api(`/api/projects/${pid}`, { method: "PATCH", json: { context, platform, repo: repo.trim(), baseBranch: baseBranch.trim(), kinds: kinds.filter((k) => k.key.trim() && k.name.trim()), checklist: items.filter((i) => i.title.trim()) } });
      setSaved("Saved");
      reload();
      setTimeout(() => setSaved(""), 2000);
    });
  }
  const active = (l: Link_) => l.active;
  const visibleLinks = links.filter((l) => showRevoked || active(l));
  const visibleKeys = keys.filter((k) => showRevoked || !k.revoked);
  const hidden = links.length - links.filter(active).length + keys.filter((k) => k.revoked).length;

  return (
    <div className="mt-6 grid gap-6 [&>*]:min-w-0">
      <ErrorNote>{msg}</ErrorNote>
      <section className="card p-5" aria-labelledby="s-about">
        <h2 id="s-about" className="section-title">
          About the app
        </h2>
        <p className="hint">Every reviewer sees it, and it goes into the prompt for your agent. What it is, who it is for, what not to touch.</p>
        <textarea className="input mt-3" rows={6} value={context} disabled={!can} onChange={(e) => setContext(e.target.value)} aria-labelledby="s-about" />

        <h2 className="section-title mt-8">Repository</h2>
        <p className="hint">PRs are compared on their own with how the base branch looks (its baseline: CI captures, base shots, approved reviews).</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input className="input font-mono" value={repo} disabled={!can} onChange={(e) => setRepo(e.target.value)} placeholder="owner/name" aria-label="Repository" />
          <input className="input font-mono" value={baseBranch} disabled={!can} onChange={(e) => setBaseBranch(e.target.value)} placeholder={d.baselines[0]?.branch ?? "develop"} aria-label="Base branch" list="branches" />
          <datalist id="branches">
            {d.baselines.map((b) => (
              <option key={b.branch} value={b.branch} />
            ))}
          </datalist>
        </div>

        <h2 className="section-title mt-8">How it’s tested</h2>
        <p className="hint">Changes the wording and what reviewers get: for a mobile app, “On mobile” with an Expo QR, deep link or download.</p>
        <div className="segmented mt-3" role="radiogroup" aria-label="Platform">
          {(
            [
              ["web", "Web"],
              ["mobile", "Mobile app"],
              ["desktop", "Desktop"],
              ["other", "Other"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={platform === k} disabled={!can} onClick={() => setPlatform(k)}>
              {l}
            </button>
          ))}
        </div>

        <h2 className="section-title mt-8">Test data types</h2>
        <p className="hint">
          The defaults ({DEFAULT_KINDS.map((k) => k.name.toLowerCase()).join(", ")}) cover almost everything. Add your own so the kit speaks your app’s
          language: pallet, table, patient… They can also come from the repo’s vistazo.json.
        </p>
        <ul className="mt-3 grid gap-2">
          {kinds.map((k, i) => {
            const up = (patch: Partial<KindDef>) => setKinds(kinds.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <li key={i} className="grid items-center gap-2 rounded-lg border border-line p-2 sm:grid-cols-[auto_120px_1fr_120px_130px_auto]">
                <span className="kind flex h-9 w-9 items-center justify-center rounded-lg bg-sunken" style={{ ["--k" as string]: `var(--k-${k.color})` }}>
                  <KindIcon icon={k.icon} />
                </span>
                <input className="input font-mono text-sm" value={k.key} disabled={!can} onChange={(e) => up({ key: e.target.value })} placeholder="key" aria-label={`Key ${i + 1}`} />
                <input className="input" value={k.name} disabled={!can} onChange={(e) => up({ name: e.target.value })} placeholder="Display name" aria-label={`Name ${i + 1}`} />
                <select className="input" value={k.color} disabled={!can} onChange={(e) => up({ color: e.target.value as KindDef["color"] })} aria-label={`Color ${i + 1}`}>
                  {KIND_COLORS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="input" value={k.icon} disabled={!can} onChange={(e) => up({ icon: e.target.value as KindDef["icon"] })} aria-label={`Icon ${i + 1}`}>
                  {KIND_ICONS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                {can && (
                  <button className="btn btn-danger" onClick={() => setKinds(kinds.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {can && (
          <button className="btn btn-sm mt-2" onClick={() => setKinds([...kinds, { key: "", name: "", color: "blue", icon: "tag" }])}>
            <Plus size={14} aria-hidden /> Add type
          </button>
        )}

        <h2 className="section-title mt-8">Critical flows</h2>
        <p className="hint">What to test in every review of this app. Each review adds its own.</p>
        <ul className="mt-3 grid gap-2">
          {items.map((it, i) => (
            <li key={i} className="flex gap-2">
              <input
                className="input"
                value={it.title}
                disabled={!can}
                aria-label={`Critical flow ${i + 1}`}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
              />
              {can && (
                <button className="btn btn-danger" onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Remove flow ${i + 1}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {can && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="btn btn-sm" onClick={() => setItems([...items, { title: "" }])}>
              <Plus size={14} aria-hidden /> Add flow
            </button>
            <button className="btn btn-strong btn-sm" onClick={save}>
              Save changes
            </button>
            <span className="text-sm text-ok" aria-live="polite">
              {saved}
            </span>
          </div>
        )}
      </section>

      {d.me.can.manage && (
        <section className="card p-5" aria-labelledby="s-members">
          <h2 id="s-members" className="section-title">
            People with an account
          </h2>
          <p className="hint">Only they can approve or request changes. Editor: publishes, edits and resolves. Reviewer: tests, comments and approves.</p>
          <ul className="mt-3 divide-y divide-line text-sm">
            {d.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  {m.name} <span className="text-muted">{m.email}</span>
                </span>
                <span className="chip bg-neutral text-ink">{ROLE[m.role] ?? m.role}</span>
                {m.role !== "owner" && (
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() => run(async () => (await api(`/api/projects/${pid}/members?userId=${m.id}`, { method: "DELETE" }), reload()))}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = Object.fromEntries(new FormData(form));
              run(async () => {
                await api(`/api/projects/${pid}/members`, { method: "POST", json: f });
                form.reset();
                reload();
              });
            }}
          >
            <input name="email" type="email" required placeholder="Their account email" aria-label="Email" className="input max-w-xs" />
            <select name="role" className="input w-auto" aria-label="Role">
              <option value="reviewer">Reviewer</option>
              <option value="editor">Editor</option>
            </select>
            <button className="btn">Add</button>
          </form>
        </section>
      )}

      {d.me.can.publish && (
        <section className="card p-5" aria-labelledby="s-links">
          <h2 id="s-links" className="section-title">
            Guest links
          </h2>
          <p className="hint">They are created from each review with “Share” and only open that review. Revoking cuts access right away, screenshots and videos included.</p>
          <ul className="mt-3 divide-y divide-line text-sm">
            {visibleLinks.length === 0 && <li className="py-3 text-muted">No active links.</li>}
            {visibleLinks.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  {l.label}
                  <span className="block text-sm text-muted">
                    {l.review ? `#${l.review.number} ${l.review.title}` : "The whole app (old link)"}
                    {l.expiresAt ? `, expires ${fmtDate(l.expiresAt)}` : ""}
                  </span>
                </span>
                {active(l) ? (
                  <button className="btn btn-danger btn-sm" onClick={() => run(async () => (await api(`/api/projects/${pid}/links/${l.id}`, { method: "DELETE" }), loadAccess()))}>
                    Revoke
                  </button>
                ) : (
                  <span className="chip bg-neutral text-muted">{l.revoked ? "Revoked" : "Expired"}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.me.can.manage && <Integrations pid={pid} />}

      {d.me.can.manage && (
        <section className="card p-5" aria-labelledby="s-keys">
          <h2 id="s-keys" className="section-title">
            Keys for your agent
          </h2>
          <p className="hint">For the CLI and MCP. They only publish versions and read this app’s feedback: they don’t comment, resolve or approve.</p>
          {secret && (
            <div className="mt-3 rounded-lg border border-accent/50 bg-sunken p-3">
              <p className="text-sm font-medium">Copy it now. It won’t be shown again.</p>
              <code data-testid="secret" className="mt-2 block break-all font-mono text-xs">
                {secret}
              </code>
              <div className="mt-2">
                <CopyButton text={secret} />
              </div>
            </div>
          )}
          <ul className="mt-3 divide-y divide-line text-sm">
            {visibleKeys.length === 0 && <li className="py-3 text-muted">No active keys.</li>}
            {visibleKeys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  {k.label} <code className="font-mono text-xs text-muted">{k.prefix}…</code>
                </span>
                {k.revoked ? (
                  <span className="chip bg-neutral text-muted">Revoked</span>
                ) : (
                  <button className="btn btn-danger btn-sm" onClick={() => run(async () => (await api(`/api/projects/${pid}/keys/${k.id}`, { method: "DELETE" }), loadAccess()))}>
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const label = new FormData(e.currentTarget).get("label");
              run(async () => {
                const r = await api(`/api/projects/${pid}/keys`, { method: "POST", json: { label } });
                setSecret(r.key);
                loadAccess();
              });
            }}
          >
            <input name="label" required placeholder="For example: Claude Code on my laptop" aria-label="Key name" className="input max-w-xs" />
            <button className="btn">Create key</button>
          </form>
          <h3 className="mt-6 text-sm font-semibold">Connect your repo</h3>
          <p className="hint">A vistazo.json at the repo root (no secrets) and the key in an environment variable. The Vistazo skill teaches your agent to publish with screenshots, a test kit and QR codes.</p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-sunken p-3 font-mono text-xs leading-relaxed text-ink">{`// vistazo.json
{
  "url": "${typeof location !== "undefined" ? location.origin : ""}",
  "project": "${pid}",
  "platform": "${platform}",
  "kit": ".vistazo/kit.json",
  "kinds": [{ "key": "pallet", "name": "Pallet", "color": "orange", "icon": "stack" }]
}`}</pre>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-sunken p-3 font-mono text-xs leading-relaxed text-ink">{`export VISTAZO_API_KEY=vzk_…            # never in the repo
vistazo publish --capture --title "…"   # the current branch picks the review
vistazo publish --shots ./screenshots --qr "exp+miapp://expo-development-client/?url=…"
vistazo feedback                        # feedback for your branch's review`}</pre>
        </section>
      )}
      {hidden > 0 && (
        <button className="btn btn-quiet btn-sm justify-self-start text-muted" onClick={() => setShowRevoked((v) => !v)}>
          {showRevoked ? "Hide revoked and expired" : `Show ${plural(hidden, "revoked or expired item", "revoked or expired items")}`}
        </button>
      )}
    </div>
  );
}
