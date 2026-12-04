"use client";
import { CheckCircle, GithubLogo, PaperPlaneTilt, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { api, fmtDate } from "@/lib/client";
import { CopyButton, ErrorNote } from "./ui";

type HookEvent = "published" | "verdict" | "comment" | "closed";
type View = {
  github: { repo: string; tokenHint: string; prComment: boolean; statusCheck: boolean; connectedAt: number; connectedBy: string } | null;
  webhooks: { id: string; host: string; format: "slack" | "discord" | "json"; events: HookEvent[]; signed: boolean; createdAt: number; last: { at: number; ok: boolean; status?: number; error?: string } | null }[];
  secret?: string;
  test?: { ok: boolean; error?: string };
};

const EVENTS: [HookEvent, string][] = [
  ["published", "New version"],
  ["verdict", "Review finished"],
  ["comment", "Comment"],
  ["closed", "Review closed"],
];
const FORMAT = { slack: "Slack", discord: "Discord", json: "JSON (signed)" };

/** Settings: GitHub (PR comment + status check) and webhooks. Owner only. */
export default function Integrations({ pid }: { pid: string }) {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<HookEvent[]>(["published", "verdict", "closed"]);

  const load = useCallback(() => api<View>(`/api/projects/${pid}/integrations`).then(setV).catch((e) => setMsg(e.message)), [pid]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(json: Record<string, unknown>) {
    setMsg("");
    setNote("");
    setBusy(true);
    try {
      const r = await api<View>(`/api/projects/${pid}/integrations`, { method: "POST", json });
      setV(r);
      if (r.secret) setSecret(r.secret);
      if (r.test) setNote(r.test.ok ? "Test message sent." : `The test failed: ${r.test.error ?? "no answer"}`);
      return true;
    } catch (e) {
      setMsg((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!v) return null;
  const g = v.github;

  return (
    <section className="card p-5" aria-labelledby="s-integrations">
      <h2 id="s-integrations" className="section-title">
        Integrations
      </h2>
      <p className="hint">Tell GitHub and your team’s chat what happens in each review. Secrets are encrypted and never shown again.</p>
      <ErrorNote>{msg}</ErrorNote>

      <h3 className="mt-6 flex items-center gap-2 text-sm font-semibold">
        <GithubLogo size={18} aria-hidden /> GitHub
      </h3>
      {g ? (
        <div className="mt-2 grid gap-3">
          <p className="text-sm">
            Connected to <code className="font-mono text-[13px]">{g.repo}</code> with the token <code className="font-mono text-[13px]">{g.tokenHint}</code>
            <span className="text-muted">
              {" "}
              by {g.connectedBy}, {fmtDate(g.connectedAt)}
            </span>
          </p>
          <fieldset className="grid gap-2 text-sm">
            <legend className="sr-only">What Vistazo writes on GitHub</legend>
            <label className="inline-flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={g.prComment} disabled={busy} onChange={(e) => act({ action: "github.update", prComment: e.target.checked, statusCheck: g.statusCheck })} />
              <span>
                One comment on the pull request, kept up to date
                <span className="block text-[13px] text-muted">State, version, open comments and links. Never the text of comments or screenshots.</span>
              </span>
            </label>
            <label className="inline-flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={g.statusCheck} disabled={busy} onChange={(e) => act({ action: "github.update", prComment: g.prComment, statusCheck: e.target.checked })} />
              <span>
                The <code className="font-mono text-[13px]">vistazo/review</code> check
                <span className="block text-[13px] text-muted">Pending until approved, failing when changes are requested. Make it required in the branch rules and nothing merges without a visual approval.</span>
              </span>
            </label>
          </fieldset>
          <div>
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => confirm("Disconnect GitHub? The PR comments stay, but stop updating.") && act({ action: "github.disconnect" })}>
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <form
          className="mt-2 grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const done = await act({ action: "github.connect", repo: f.get("repo"), token: f.get("token"), prComment: f.get("prComment") === "on", statusCheck: f.get("statusCheck") === "on" });
            if (done) form.reset();
          }}
        >
          <p className="text-sm text-muted">
            Create a fine-grained token for that one repo with <b className="font-medium text-ink">Pull requests: read and write</b> and{" "}
            <b className="font-medium text-ink">Commit statuses: read and write</b>. Reviews find their PR by the PR link or by their branch.
          </p>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
            <input name="repo" required placeholder="owner/repo" aria-label="Repository" className="input font-mono text-[13px]" />
            <input name="token" required type="password" autoComplete="off" placeholder="github_pat_…" aria-label="GitHub token" className="input font-mono text-[13px]" />
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <label className="inline-flex items-center gap-2">
              <input name="prComment" type="checkbox" defaultChecked className="h-4 w-4 accent-[var(--accent)]" /> PR comment
            </label>
            <label className="inline-flex items-center gap-2">
              <input name="statusCheck" type="checkbox" defaultChecked className="h-4 w-4 accent-[var(--accent)]" /> Status check
            </label>
          </div>
          <div>
            <button className="btn" disabled={busy}>
              {busy ? "Checking the token…" : "Connect GitHub"}
            </button>
          </div>
        </form>
      )}

      <h3 className="mt-8 flex items-center gap-2 text-sm font-semibold">
        <PaperPlaneTilt size={18} aria-hidden /> Webhooks
      </h3>
      <p className="hint">A Slack or Discord incoming webhook, or any https endpoint (JSON, signed with HMAC-SHA256 in X-Vistazo-Signature).</p>
      {secret && (
        <div className="mt-3 rounded-lg border border-accent/50 bg-sunken p-3">
          <p className="text-sm font-medium">Signing secret. Copy it now: it won’t be shown again.</p>
          <code className="mt-2 block break-all font-mono text-xs">{secret}</code>
          <div className="mt-2">
            <CopyButton text={secret} />
          </div>
        </div>
      )}
      <ul className="mt-3 divide-y divide-line text-sm">
        {v.webhooks.length === 0 && <li className="py-3 text-muted">No webhooks.</li>}
        {v.webhooks.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="font-medium">{FORMAT[h.format]}</span> <span className="text-muted">{h.host}</span>
              <span className="block text-[13px] text-muted">{EVENTS.filter(([k]) => h.events.includes(k)).map(([, l]) => l).join(", ")}</span>
              {h.last && (
                <span className={`mt-0.5 inline-flex items-center gap-1 text-[13px] ${h.last.ok ? "text-ok" : "text-bad"}`}>
                  {h.last.ok ? <CheckCircle size={14} aria-hidden /> : <WarningCircle size={14} aria-hidden />}
                  {h.last.ok ? "Delivered" : (h.last.error ?? "Failed")}, {fmtDate(h.last.at)}
                </span>
              )}
            </span>
            <button className="btn btn-sm" disabled={busy} onClick={() => act({ action: "hook.test", hookId: h.id })}>
              Send a test
            </button>
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => act({ action: "hook.remove", hookId: h.id })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ok" aria-live="polite">
        {note}
      </p>
      <form
        className="mt-3 grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const done = await act({ action: "hook.add", url: f.get("url"), format: f.get("format"), events });
          if (done) form.reset();
        }}
      >
        <div className="flex flex-wrap gap-2">
          <input name="url" required type="url" placeholder="https://hooks.slack.com/services/…" aria-label="Webhook link" className="input min-w-0 flex-1 basis-72" />
          <select name="format" className="input w-auto" aria-label="Format" defaultValue="slack">
            {Object.entries(FORMAT).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <legend className="sr-only">Events</legend>
          {EVENTS.map(([k, l]) => (
            <label key={k} className="inline-flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={events.includes(k)} onChange={(e) => setEvents(e.target.checked ? [...events, k] : events.filter((x) => x !== k))} />
              {l}
            </label>
          ))}
        </fieldset>
        <div>
          <button className="btn" disabled={busy || events.length === 0}>
            Add webhook
          </button>
        </div>
      </form>
    </section>
  );
}
