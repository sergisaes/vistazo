import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHookUrl, hookPayload, prOf, renderPrComment, statusFor } from "../src/lib/integrations";
import { open, seal } from "../src/lib/secretbox";

// The encryption key is read when used, so setting it here is enough.
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret-0123456789";
type State = Parameters<typeof renderPrComment>[0];

const state = (over: Partial<State> = {}): State =>
  ({
    review: { id: "rv1", number: 4, title: "Checkout <script>alert(1)</script> | [link](x)", versionCount: 2, status: "open", branch: "feature/x" },
    revision: { id: "rev2", number: 2, previews: [], flows: [], liveUrl: "https://brasa.test/v2/" },
    stage: "pending",
    label: "v2 not reviewed",
    open: 3,
    verdicts: [],
    screens: 5,
    ...over,
  }) as unknown as State;

test("secrets round-trip and tampering is rejected", () => {
  const s = seal("github_pat_123");
  assert.notEqual(s, "github_pat_123");
  assert.equal(open(s), "github_pat_123");
  const parts = s.split(".");
  parts[2] = parts[2].slice(0, -2) + (parts[2].endsWith("A") ? "BB" : "AA");
  assert.equal(open(parts.join(".")), null);
  assert.equal(open("garbage"), null);
});

test("PR links only count for the connected repo", () => {
  assert.equal(prOf("https://github.com/o/r/pull/12", "o/r"), 12);
  assert.equal(prOf("https://github.com/O/R/pull/12/files", "o/r"), 12);
  assert.equal(prOf("https://github.com/other/r/pull/12", "o/r"), null);
  assert.equal(prOf("https://evil.test/o/r/pull/12", "o/r"), null);
  assert.equal(prOf(undefined, "o/r"), null);
});

test("status check follows the review state", () => {
  assert.equal(statusFor(state()).state, "pending");
  assert.equal(statusFor(state({ stage: "changes" })).state, "failure");
  const ok = statusFor(state({ stage: "approved", verdicts: [{ kind: "approve", name: "Jordi" }] }));
  assert.equal(ok.state, "success");
  assert.match(ok.description, /Jordi/);
  // New commits after the reviewed version: never green.
  assert.equal(statusFor(state({ stage: "approved" }), "New commits").state, "pending");
});

test("PR comment: marker, escaped title, links, and no comment text", () => {
  const md = renderPrComment(state({ verdicts: [{ kind: "changes", name: "Ana" }] }), "https://vistazo.test");
  assert.ok(md.startsWith("<!-- vistazo:review:rv1 -->"));
  assert.ok(!md.includes("<script>"));
  assert.ok(!md.includes("[link](x)"));
  assert.match(md, /\[Open the review\]\(https:\/\/vistazo\.test\/r\/rev2\)/);
  assert.match(md, /What changed since v1/);
  assert.match(md, /Ana requested changes/);
});

test("chat webhooks escape third-party text; JSON keeps it apart", () => {
  const e = { type: "comment" as const, reviewId: "rv1", origin: "https://vistazo.test", actor: { kind: "guest" as const, name: "<!channel> Eve" }, excerpt: "<https://evil.test|click> & <!here>" };
  const slack = hookPayload({ format: "slack" }, { id: "p", name: "Brasa" }, state(), e) as { text: string };
  assert.ok(!/<!channel>|<!here>|<https:\/\/evil/.test(slack.text));
  assert.match(slack.text, /&lt;!channel&gt;/);
  const discord = hookPayload({ format: "discord" }, { id: "p", name: "Brasa" }, state(), e) as { allowed_mentions: { parse: string[] } };
  assert.deepEqual(discord.allowed_mentions.parse, []);
  const json = hookPayload({ format: "json" }, { id: "p", name: "Brasa" }, state(), e) as { untrusted: { comment: string }; review: { url: string } };
  assert.equal(json.untrusted.comment, e.excerpt);
  assert.equal(json.review.url, "https://vistazo.test/r/rev2");
});

test("webhook URLs: https only, no private or local addresses", async () => {
  delete process.env.VISTAZO_DEV_ALLOW_LOCAL_HOOKS;
  assert.ok(await checkHookUrl("http://hooks.slack.com/x"));
  assert.ok(await checkHookUrl("https://localhost/x"));
  assert.ok(await checkHookUrl("https://127.0.0.1/x"));
  assert.ok(await checkHookUrl("https://169.254.169.254/latest/meta-data"));
  assert.ok(await checkHookUrl("https://10.0.0.5/x"));
  assert.ok(await checkHookUrl("https://[::1]/x"));
  assert.ok(await checkHookUrl("https://user:pw@example.com/x"));
  assert.ok(await checkHookUrl("not a url"));
  assert.equal(await checkHookUrl("https://93.184.215.14/x"), null);
});
