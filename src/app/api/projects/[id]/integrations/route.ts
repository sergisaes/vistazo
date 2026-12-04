import { nanoid } from "nanoid";
import { z } from "zod";
import { access, need, randomToken } from "@/lib/auth";
import { col } from "@/lib/db";
import { bad, handle, ok } from "@/lib/http";
import { checkHookUrl, getIntegrations, gh, GithubError, REPO_RE, sendHook } from "@/lib/integrations";
import type { Integrations, Webhook } from "@/lib/model";
import { hint, seal } from "@/lib/secretbox";

type Ctx = { params: Promise<{ id: string }> };

// Integrations of an app (owner only). Secrets come in once and never go back out:
// the client only sees the repo, the last characters of the token and each webhook's host.

function view(i: Integrations | null) {
  return {
    github: i?.github
      ? { repo: i.github.repo, tokenHint: i.github.tokenHint, prComment: i.github.prComment, statusCheck: i.github.statusCheck, connectedAt: i.github.connectedAt, connectedBy: i.github.connectedBy.name }
      : null,
    webhooks: (i?.webhooks ?? []).map((h) => ({ id: h.id, host: h.host, format: h.format, events: h.events, signed: !!h.secret, createdAt: h.createdAt, last: h.last ?? null })),
  };
}

export const GET = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  need(await access(req, id), "manage");
  return ok(view(await getIntegrations(id)));
});

const events = z.array(z.enum(["published", "verdict", "comment", "closed"])).min(1);
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("github.connect"),
    repo: z.string().trim().regex(REPO_RE, "Repo as owner/name"),
    token: z.string().trim().min(20).max(400),
    prComment: z.boolean().default(true),
    statusCheck: z.boolean().default(true),
  }),
  z.object({ action: z.literal("github.update"), prComment: z.boolean(), statusCheck: z.boolean() }),
  z.object({ action: z.literal("github.disconnect") }),
  z.object({ action: z.literal("hook.add"), url: z.string().trim().max(2000), format: z.enum(["slack", "discord", "json"]), events }),
  z.object({ action: z.literal("hook.update"), hookId: z.string().max(20), events }),
  z.object({ action: z.literal("hook.remove"), hookId: z.string().max(20) }),
  z.object({ action: z.literal("hook.test"), hookId: z.string().max(20) }),
]);

export const POST = handle(async (req: Request, { params }: Ctx) => {
  const { id } = await params;
  const a = await access(req, id);
  need(a, "manage");
  const b = schema.parse(await req.json());
  const ref = col.integrations().doc(id);
  const cur = (await getIntegrations(id)) ?? { projectId: id };
  let extra: Record<string, unknown> = {};

  if (b.action === "github.connect") {
    // Check the token can see the repo before saving anything.
    try {
      const r = await gh<{ full_name: string; private: boolean }>(b.token, "GET", `/repos/${b.repo}`);
      extra = { repo: { name: r.full_name, private: r.private } };
    } catch (e) {
      const s = e instanceof GithubError ? e.status : 0;
      throw bad(s === 401 ? "GitHub rejected the token." : s === 404 ? "That repo can't be found with this token. Check the name and that the token has access to it." : `Couldn't reach GitHub (${(e as Error).message}).`);
    }
    cur.github = {
      repo: (extra.repo as { name: string }).name,
      token: seal(b.token),
      tokenHint: hint(b.token),
      prComment: b.prComment,
      statusCheck: b.statusCheck,
      connectedAt: Date.now(),
      connectedBy: { id: a.author.id ?? "", name: a.author.name },
    };
  } else if (b.action === "github.update") {
    if (!cur.github) throw bad("GitHub is not connected");
    cur.github = { ...cur.github, prComment: b.prComment, statusCheck: b.statusCheck };
  } else if (b.action === "github.disconnect") {
    delete cur.github;
  } else if (b.action === "hook.add") {
    const problem = await checkHookUrl(b.url);
    if (problem) throw bad(problem);
    if ((cur.webhooks ?? []).length >= 10) throw bad("Up to 10 webhooks per app");
    const secret = b.format === "json" ? `vzs_${randomToken(24)}` : undefined;
    const h: Webhook = { id: nanoid(8), url: seal(b.url), host: new URL(b.url).host, format: b.format, events: b.events, createdAt: Date.now(), ...(secret ? { secret: seal(secret) } : {}) };
    cur.webhooks = [...(cur.webhooks ?? []), h];
    if (secret) extra = { secret }; // shown once
  } else if (b.action === "hook.update") {
    cur.webhooks = (cur.webhooks ?? []).map((h) => (h.id === b.hookId ? { ...h, events: b.events } : h));
  } else if (b.action === "hook.remove") {
    cur.webhooks = (cur.webhooks ?? []).filter((h) => h.id !== b.hookId);
  } else if (b.action === "hook.test") {
    const h = (cur.webhooks ?? []).find((x) => x.id === b.hookId);
    if (!h) throw bad("That webhook does not exist");
    const text = `Vistazo is connected to ${a.project.name}. This is a test message.`;
    const payload = h.format === "json" ? { event: "test", at: Date.now(), app: { id, name: a.project.name } } : h.format === "discord" ? { content: text, allowed_mentions: { parse: [] } } : { text };
    const r = await sendHook(h, payload);
    h.last = { at: Date.now(), ok: r.ok, ...("status" in r && r.status ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}) };
    extra = { test: r };
  }
  await ref.set(cur);
  return ok({ ...view(cur), ...extra });
});
