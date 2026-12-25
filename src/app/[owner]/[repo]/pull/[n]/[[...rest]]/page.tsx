"use client";
import { GithubLogo } from "@phosphor-icons/react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import TopBar, { Crumb } from "@/components/TopBar";
import { CopyButton, ErrorNote } from "@/components/ui";
import { api, devLogin } from "@/lib/client";
import type { ReviewSummary } from "@/lib/revisions";

/** The same address as on GitHub, with this host: opens the visual review of that pull request. */
export default function PullPage() {
  const { owner, repo, n } = useParams<{ owner: string; repo: string; n: string }>();
  const router = useRouter();
  const [state, setState] = useState<"loading" | "none" | "out">("loading");
  const [err, setErr] = useState("");
  useEffect(() => {
    api<{ found: { review: ReviewSummary } | null }>(`/api/pr?repo=${encodeURIComponent(`${owner}/${repo}`)}&n=${encodeURIComponent(n)}`)
      .then((r) => (r.found ? router.replace(`/r/${r.found.review.latestRevisionId}${location.search}`) : setState("none")))
      .catch(async (e: Error & { status?: number }) => {
        if (e.status === 401 && (await devLogin())) return location.reload();
        if (e.status === 401) setState("out");
        else setErr(e.message);
      });
  }, [owner, repo, n, router]);
  const cmd = `vistazo pr ${n}`;
  return (
    <>
      <TopBar>
        <Crumb>
          {owner}/{repo}
        </Crumb>
        <Crumb>#{n}</Crumb>
      </TopBar>
      <main className="mx-auto max-w-lg px-4 py-16">
        {err ? (
          <ErrorNote>{err}</ErrorNote>
        ) : state === "loading" ? (
          <div className="h-32 animate-pulse rounded-xl bg-sunken" aria-busy="true" aria-label="Looking for the review" />
        ) : state === "out" ? (
          <Link className="btn btn-primary min-h-10" href={`/?next=${encodeURIComponent(`/${owner}/${repo}/pull/${n}`)}`}>
            Sign in to see this review
          </Link>
        ) : (
          <div className="grid gap-4">
            <h1 className="text-2xl font-semibold tracking-tight">No review for #{n} yet</h1>
            <p className="text-muted">Run this in the repo and it fills itself in from the pull request.</p>
            <div className="flex items-center justify-between gap-3 rounded-lg bg-sunken px-3 py-2 font-mono text-sm">
              {cmd}
              <CopyButton text={cmd} />
            </div>
            <a className="btn justify-self-start" href={`https://github.com/${owner}/${repo}/pull/${n}`}>
              <GithubLogo size={16} aria-hidden /> Open on GitHub
            </a>
          </div>
        )}
      </main>
    </>
  );
}
