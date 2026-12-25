"use client";
import { ArrowRight, GitBranch, GithubLogo, Lightning, Plus } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Thumb } from "@/components/review/Shot";
import TopBar from "@/components/TopBar";
import { AppMark, ErrorNote, StateLabel, plainTitle, plural, prNumber } from "@/components/ui";
import { api, devLogin } from "@/lib/client";
import type { NextStep } from "@/lib/flow";
import type { ReviewSummary } from "@/lib/revisions";

type P = { id: string; name: string; role: string; reviewCount: number | null; repo: string | null; baseBranch: string | null; loose: boolean };
type Item = { project: { id: string; name: string }; review: ReviewSummary; step: NextStep };


const ROLE: Record<string, string> = { owner: "Owner", editor: "Editor", reviewer: "Reviewer" };

export default function Home() {
  const [projects, setProjects] = useState<P[] | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const fail = (e: Error & { status?: number }) => (e.status === 401 ? devLogin().then((ok) => (ok ? location.reload() : (location.href = "/"))) : setErr(e.message));
    api<{ projects: P[] }>("/api/projects").then((r) => setProjects(r.projects)).catch(fail);
    api<{ items: Item[] }>("/api/inbox").then((r) => setItems(r.items)).catch(fail);
  }, []);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const r = await api<{ id: string }>("/api/projects", { method: "POST", json: f });
      location.href = `/p/${r.id}`;
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  /** A review that belongs to no repo: it goes to the user's own "No project" bucket. */
  async function quick() {
    try {
      const r = await api<{ id: string }>("/api/projects", { method: "POST", json: { loose: true } });
      location.href = `/p/${r.id}/new`;
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <>
      <TopBar />
      <main className="mx-auto grid w-full max-w-[1120px] grid-cols-[minmax(0,1fr)] gap-10 px-4 py-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        {err && <div className="lg:col-span-2"><ErrorNote>{err}</ErrorNote></div>}
        <section aria-labelledby="toca">
          <h1 id="toca" className="text-2xl font-semibold tracking-tight">
            Your turn
          </h1>
          <p className="mt-1 text-sm text-muted">Reviews across all your projects where the next step is yours.</p>
          <ul className="mt-5 grid gap-2">
            {items === null && <li className="h-20 animate-pulse rounded-xl bg-sunken" />}
            {items?.length === 0 && (
              <li className="card px-5 py-8 text-center text-sm text-muted">Nothing pending. When someone asks you to review, or you get feedback back, it shows up here.</li>
            )}
            {items?.map(({ project, review: r, step }) => (
              <li key={r.id}>
                <Link
                  href={`/r/${r.latestRevisionId}`}
                  className="card group flex flex-col gap-3 p-4 transition-colors hover:border-field sm:flex-row sm:items-center"
                >
                  <span className="hidden sm:block">
                    <AppMark name={project.name} size={32} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StateLabel stage={r.stage} label={r.stageLabel} />
                      <span className="text-sm text-muted">{project.name}</span>
                    </div>
                    <p className="mt-1.5 font-medium">
                      <span className="text-muted tabular">#{prNumber(r.prUrl) ?? r.number}</span> {plainTitle(r)}
                    </p>
                    {r.diff && (r.diff.changed || r.diff.added || r.diff.removed) ? (
                      <p className="mt-1 flex items-center gap-3 text-[13px] text-muted tabular" title={`Compared with ${r.diff.label}`}>
                        {([[r.diff.changed, "bg-accent", "changed"], [r.diff.added, "bg-ok", "new"], [r.diff.removed, "bg-bad", "removed"]] as const).map(([n, c, l]) =>
                          n ? (
                            <span key={l} className="inline-flex items-center gap-1" aria-label={`${n} ${l}`}>
                              <span aria-hidden className={`h-2 w-2 rounded-full ${c}`} />
                              {n}
                            </span>
                          ) : null,
                        )}
                        <span className="font-mono text-xs">vs {r.diff.label}</span>
                      </p>
                    ) : null}
                  </div>
                  {r.thumbs.length > 0 && (
                    <span className="hidden shrink-0 items-center gap-1 md:flex" aria-hidden>
                      {r.thumbs.slice(0, 3).map((t) => (
                        <span key={t.pathname} className="relative">
                          <Thumb asset={t} portrait={t.portrait ?? true} mini className={t.status === "same" ? "opacity-50" : ""} />
                          {(t.status === "changed" || t.status === "new") && <span className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-card ${t.status === "new" ? "bg-ok" : "bg-accent"}`} />}
                        </span>
                      ))}
                    </span>
                  )}
                  {step.primary && (
                    <span className="inline-flex items-center gap-1 text-sm font-medium text-accent-ink group-hover:underline">
                      {step.primary.label}
                      <ArrowRight size={15} aria-hidden />
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="apps" className="lg:pt-1">
          <div className="flex items-end justify-between gap-4">
            <h2 id="apps" className="text-base font-semibold">
              Projects
            </h2>
            <span className="flex gap-2">
              <button className="btn btn-sm btn-quiet" onClick={quick} title="A review that belongs to no project">
                <Lightning size={15} aria-hidden /> Quick review
              </button>
              <button className="btn btn-sm" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
                <Plus size={15} aria-hidden /> New
              </button>
            </span>
          </div>
          {creating && (
            <form onSubmit={create} className="card mt-4 grid gap-4 p-5">
              <div>
                <label className="label" htmlFor="pn">
                  Name
                </label>
                <input id="pn" name="name" required className="input" placeholder="Ordering app" autoFocus />
              </div>
              <div>
                <label className="label" htmlFor="pr">
                  Repository <span className="font-normal text-muted">(optional)</span>
                </label>
                <input id="pr" name="repo" className="input font-mono" placeholder="owner/name" pattern="[\w.-]+/[\w.-]+" />
              </div>
              <div>
                <label className="label" htmlFor="pc">
                  About the app <span className="font-normal text-muted">(optional)</span>
                </label>
                <textarea id="pc" name="context" rows={3} className="input" placeholder="What it is, who it is for, what not to touch." />
                <p className="hint">Every reviewer sees it, and it goes into the prompt for your agent.</p>
              </div>
              <div>
                <button className="btn btn-strong">Create project</button>
              </div>
            </form>
          )}
          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
            {projects === null && <li className="h-16 animate-pulse bg-sunken" />}
            {projects?.length === 0 && <li className="px-5 py-8 text-center text-sm text-muted">No projects yet. One per repo (or app); its PRs live inside.</li>}
            {projects?.map((p) => (
              <li key={p.id}>
                <Link href={`/p/${p.id}`} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-sunken/60">
                  {p.loose ? (
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-field text-muted">
                      <Lightning size={16} aria-hidden />
                    </span>
                  ) : (
                    <AppMark name={p.name} size={32} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                      {p.repo && (
                        <span className="inline-flex min-w-0 items-center gap-1 font-mono text-xs">
                          <GithubLogo size={13} aria-hidden />
                          <span className="truncate">{p.repo}</span>
                        </span>
                      )}
                      {p.baseBranch && (
                        <span className="inline-flex items-center gap-1 font-mono text-xs">
                          <GitBranch size={13} aria-hidden />
                          {p.baseBranch}
                        </span>
                      )}
                      <span>
                        {p.reviewCount != null ? plural(p.reviewCount, "review", "reviews") : "No reviews"}
                        {!p.loose && ` · ${ROLE[p.role] ?? p.role}`}
                      </span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
