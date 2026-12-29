#!/usr/bin/env node
// vistazo: publish visual reviews from your agent and collect the feedback.
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { capture, captureForPublish, changedFiles, client, downloadCommentImages, downloadDiff, env, fromDir, gitBranch, gitCommit, gitRoot, latestRevision, loadConfig, loadKit, pickFlows, prForBranch, publish, publishBaseline, publishPr, scanKit, targetsFrom } from "../lib/core.mjs";

const HELP = `vistazo: visual review for people who build with agents

Variables: VISTAZO_API_KEY (the app's agent key; never in the repo).
URL and app come from VISTAZO_URL / VISTAZO_PROJECT or from vistazo.json at the repo root:
  { "url": "https://…", "project": "…", "platform": "web|mobile", "kit": "path or https://…",
    "open": [{ "kind": "qr", "label": "Expo", "url": "exp+app://…" }],
    "kinds": [{ "key": "pallet", "name": "Pallet", "color": "orange", "icon": "stack" }],
    "baseUrl": "…", "flows": [ … flows for --capture … ] }

  vistazo init [--out vistazo.json]
      Looks at the repo (Next, Vite, Expo, native Android…) and writes a first config:
      web or phone, how to open it, one screen per route it finds. Refine it after.

  vistazo pr [number|link|branch] [--shots dir] [--base-shots dir] [--summary "…"] [--force]
      A pull request as a visual review, on its own: title, description, code, the
      screens that code touches, and its screenshots: the ones taken with "vistazo shot"
      on that branch, a folder, or the Before/After tables and images in its description.
      Run it again whenever: it only publishes when something changed. Reads GitHub with
      gh, never writes there.
  vistazo sync [--author @me|all|login] [--limit 30]
      The same for every open PR that touches a screen. Put it on a timer.

  vistazo shot ["Screen name"] [--flow "Checkout"] [--before] [--note "…"] [--file img]
      Photographs what the phone shows right now and keeps it for this branch, outside
      the repo. --before: how it was (same name = same screen). No name: read from the
      screen. "vistazo pr" and "vistazo publish" pick them up.
  vistazo record [--before] [--flow "…"] [--for seconds]
      The same, on its own, each time the phone settles on a new screen: just use the app.
  vistazo shots [--clear]        What is waiting for this branch.
  vistazo impact [--target branch] [--json]
      Which screens this branch's code touches, following the imports.

  vistazo capture  [--config f] [--live-url URL | --app file.apk | --link URL] [--out dir]
      Walks the flows on YOUR machine and leaves screenshots + manifest.json: the web
      with Playwright; a phone app with adb (Android device or emulator) or simctl (iOS
      simulator), as "device" in the config says. Look at them before publishing.

  Comparing two versions (any publish --capture):
      --base-url URL        web: the version to compare with (production, main's preview…)
      --app f.apk|f.app     phone: install this build first      (--base-app for the base)
      --link URL            phone: open this link before each flow, e.g. an Expo dev-client
                            or EAS Update URL                    (--base-link for the base)
      Both versions are captured with the same flows and Vistazo compares them, screen by
      screen, on the server.
      --only-changed        capture only the flows whose "paths" match the files this
                            branch changed (vs --target / baseBranch); "shared" globs in
                            the config bring every flow in.

  vistazo publish  --title "…" [--summary "…" | --summary-file f.md] [--live-url URL]
                   [--config vistazo.config.json] [--capture | --shots dir]
                   [--concept "Name" | --branch name | --review id] [--design URL]... [--pr URL] [--test-data "…"]
                   [--kit kit.json|labels.html|https://…]
                   [--qr URL [--qr-label "…"]] [--deeplink URL] [--download URL]
                   [--base-shots dir [--base-label develop]] [--meta key=value]...
      Publishes a version. It goes to the open review for the current git branch (or
      creates one); --review sends it to a specific review. --concept "Fast checkout" is
      for designs: each publish is the next version of that concept, with no branch and
      no code needed (--pr only mentions one). --design is where that version's design
      opens (a Claude artifact, Figma…), as "https://…" or "Name | https://…": with it,
      no screenshots are needed. --capture walks the flows
      first; --shots publishes an existing folder (by hand, simulator, Appium,
      Maestro…: <flow>__<step>.png; --assets is the same). --base-shots: the same
      screens on the base branch, so reviewers see before and after this PR.
      --kit attaches the test kit
      (QR label page format: its JSON or the whole HTML page). --qr / --deeplink /
      --download: how to open the version on a phone (Expo or Metro QR, EAS Update
      link, TestFlight, APK…). The review's open comments carry over to the new
      version on their own. Without --pr, the PR comes from the GitHub Actions event
      or from gh (read only). The commit (meta.commit) is sent so that, with the
      GitHub integration on, the vistazo/review check lands on the right commit.

      Without --base-shots Vistazo compares on its own with the baseline of the branch
      the PR merges into (--target, or "baseBranch" in vistazo.json, or the only one).

  vistazo baseline --branch develop (--capture | --shots dir) [--default]
      What a branch looks like now: run it in CI on develop/main after each merge.
      Every PR is then compared with it automatically, nobody uploads "before" shots.

  vistazo diff [<versionId>] [--out dir] [--json]
      What changed in your branch's latest version, computed by Vistazo: one PNG per
      changed screen (before | after, changes numbered), ready to attach to the PR.

  vistazo page review.json [--out dir]
      The review as a page to send to someone: every screen before and now, the rounds
      of the design and what is missing. A folder with index.html and its images; no
      server, no account, nothing uploaded. Host it where your team already is.

  vistazo kit [--out kit.json]
      Builds a test kit from the test data the repo already has (fixtures, seeds, E2E
      data: slots, users, products…). Never takes passwords or tokens. Check it, then
      publish with --kit kit.json (or --kit auto to build it on the fly).

  vistazo feedback [<versionId> | --concept "Name"] [--json] [--images dir]
      Prompt for your agent (default) or JSON, for your branch's review. Comments that
      look like instructions for an agent are set aside; review them on the web. The
      summary for people is only on the web. --images saves, per comment on a screenshot,
      the image with its pin and what the reviewer drew, and prints where.

  vistazo fixed <commentId> [--note "what changed"] [--pr URL] [--version id]
      Tells the reviewer a comment is fixed: in the review's newest version (or
      --version), with the PR or commit that fixed it. They check it and tick it done,
      or reopen it. Publish the new version first.
  vistazo reply <commentId> --note "…"     Answers a comment (a question, a decision…).

  vistazo reviews          Lists the app's reviews.
  vistazo mcp              MCP server over stdio (for Claude Code, Cursor…).
`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", short: "c" },
    title: { type: "string", short: "t" },
    summary: { type: "string", short: "s" },
    "summary-file": { type: "string" },
    "live-url": { type: "string" },
    capture: { type: "boolean" },
    assets: { type: "string" },
    shots: { type: "string" },
    "base-shots": { type: "string" },
    concept: { type: "string" },
    design: { type: "string", multiple: true },
    "base-label": { type: "string" },
    kit: { type: "string" },
    deeplink: { type: "string" },
    download: { type: "string" },
    platform: { type: "string" },
    out: { type: "string" },
    qr: { type: "string" },
    "qr-label": { type: "string" },
    meta: { type: "string", multiple: true },
    branch: { type: "string" },
    review: { type: "string" },
    pr: { type: "string" },
    "test-data": { type: "string" },
    target: { type: "string" },
    default: { type: "boolean" },
    json: { type: "boolean" },
    "base-url": { type: "string" },
    app: { type: "string" },
    "base-app": { type: "string" },
    link: { type: "string" },
    "base-link": { type: "string" },
    "only-changed": { type: "boolean" },
    images: { type: "string" },
    note: { type: "string" },
    version: { type: "string" },
    author: { type: "string" },
    limit: { type: "string" },
    force: { type: "boolean" },
    before: { type: "boolean" },
    flow: { type: "string" },
    file: { type: "string" },
    source: { type: "string" },
    for: { type: "string" },
    clear: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
  strict: false,
});

const [cmd, arg] = positionals;
const log = (...a) => console.error(...a);

async function main() {
  if (!cmd || o.help) return console.log(HELP);
  if (cmd === "mcp") return (await import("../lib/mcp.mjs")).serve();

  if (cmd === "page") {
    if (!arg) throw new Error("Usage: vistazo page review.json [--out dir]");
    const { buildPage } = await import("../lib/page.mjs");
    const r = await buildPage(arg, o.out || path.join(path.dirname(path.resolve(arg)), "page"), { log });
    log(`✓ ${r.screens} screen(s), ${r.files.length} file(s)`);
    return console.log(r.index);
  }

  const e = env();
  const cfg = await loadConfig(o.config);
  e.url ||= (cfg.url || "").replace(/\/$/, "");
  const project = e.project || cfg.project;
  const baseUrl = o["live-url"] || cfg.baseUrl;

  if (cmd === "kit") {
    const { kit, files, skipped } = await scanKit();
    for (const f of files) log(`  · ${f}`);
    for (const x of skipped) log(`  ⨯ left out (looks secret): ${x}`);
    const n = kit.pages.reduce((a, p) => a + p.rows.reduce((b, r) => b + r.labels.length, 0), 0);
    log(`${n} label(s) in ${kit.pages.length} page(s)`);
    const json = JSON.stringify(kit, null, 2);
    if (o.out) {
      await (await import("node:fs/promises")).writeFile(o.out, json);
      return console.log(o.out);
    }
    return console.log(json);
  }

  if (cmd === "init") {
    const { existsSync } = await import("node:fs");
    const { writeFile } = await import("node:fs/promises");
    const { detect } = await import("../lib/init.mjs");
    const out = o.out || "vistazo.json";
    if (existsSync(out)) throw new Error(`${out} already exists: edit it, or use --out another.json`);
    const { notes, config } = await detect();
    for (const n of notes) log(`  · ${n}`);
    await writeFile(out, JSON.stringify(config, null, 2) + "\n");
    log(`✓ ${out}: ${config.flows.reduce((n, f) => n + f.steps.length, 0)} screen(s). Add "url" and "project", then refine the actions.`);
    return console.log(out);
  }

  // Flags → the version to capture (and the one to compare with).
  const versions = {
    liveUrl: o["live-url"],
    baseUrl: o["base-url"],
    app: o.app,
    baseApp: o["base-app"],
    link: o.link,
    baseLink: o["base-link"],
    baseLabel: o["base-label"],
    onlyChanged: !!o["only-changed"],
    against: o.target ? `origin/${o.target}` : undefined,
  };

  if (cmd === "capture") {
    const out = o.out || path.join(os.tmpdir(), `vistazo-${Date.now()}`);
    const c = pickFlows(cfg, { onlyChanged: versions.onlyChanged, against: versions.against, log });
    await capture(c, { outDir: out, target: targetsFrom(versions, cfg).head, log });
    return console.log(out);
  }

  if (cmd === "shot" || cmd === "record" || cmd === "shots") {
    const S = await import("../lib/shots.mjs");
    const dir = S.shotsDir(cfg, o.branch || gitBranch());
    if (cmd === "shots") {
      if (o.clear) {
        await (await import("node:fs/promises")).rm(dir, { recursive: true, force: true });
        return log("Cleared.");
      }
      const all = await S.readShots(dir);
      for (const s of all.now.concat(all.before.filter((b) => !all.now.some((n) => n.flow === b.flow && n.key === b.key)))) {
        const has = (l) => l.some((x) => x.flow === s.flow && x.key === s.key);
        console.log(`${has(all.before) ? "before" : "  -   "}  ${has(all.now) ? "now" : " - "}  ${s.flowTitle} > ${s.title}`);
      }
      return log(`${all.now.length} now, ${all.before.length} before, in ${dir}`);
    }
    if (cmd === "record") {
      const n = await S.record(cfg, { before: !!o.before, flow: o.flow, seconds: o.for ? Number(o.for) : undefined, log });
      return log(`✓ ${n} screen(s). Publish them with: vistazo pr`);
    }
    const r = await S.addShot(cfg, { title: positionals.slice(1).join(" ") || undefined, flow: o.flow, before: !!o.before, note: o.note, file: o.file, source: o.source, branch: o.branch });
    log(`✓ ${r.title} (${o.before ? "before" : "now"})${r.pair ? ", paired" : ""} · ${r.counts.now} now, ${r.counts.before} before`);
    return console.log(r.file);
  }

  if (cmd === "impact") {
    const { impact, readTree } = await import("../lib/impact.mjs");
    const files = changedFiles(`origin/${o.target || cfg.baseBranch || "main"}`);
    const r = impact(readTree(gitRoot() || process.cwd()), files, cfg);
    if (o.json) return console.log(JSON.stringify(r, null, 2));
    for (const s of r.screens) console.log(`${s.direct ? "edits  " : "reaches"}  ${s.name}  (${s.path}, ${s.files.length} file(s))`);
    if (r.shared.length) log(`${r.shared.length} shared file(s) behind many screens`);
    return log(`${files.length} changed file(s), ${r.screens.length} screen(s)`);
  }

  const api = client(e);
  if (!project) throw new Error("Missing VISTAZO_PROJECT");

  const say = (r) => {
    const n = `#${r.pr.number} ${r.pr.title}`;
    if (r.skipped) return log(`  ·  ${n}: touches no screen`);
    if (r.same) return log(`  =  ${n}: nothing new`);
    if (r.updated) return log(`  ↻  ${n}: code updated, same screenshots`);
    log(`  ${r.now || r.before ? "✓" : "○"}  ${n}: v${r.number}, ${r.now} now, ${r.before} before${r.now ? "" : ` · no screenshots yet, ${r.missing.length} screen(s) touched`}`);
    const miss = r.missing.filter((x) => x.direct);
    if (r.now && miss.length) log(`     without a screenshot: ${miss.map((x) => x.name).join(", ")}`);
  };
  if (cmd === "pr") {
    const r = await publishPr(api, project, cfg, arg || o.pr || o.branch, { shots: o.shots || o.assets, baseShots: o["base-shots"], baseLabel: o["base-label"], summary: o["summary-file"] ? await readFile(o["summary-file"], "utf8") : o.summary, force: o.force, log });
    say(r);
    return console.log(r.url.startsWith("/") ? e.url + r.url : r.url);
  }
  if (cmd === "sync") {
    const { listPrs } = await import("../lib/pr.mjs");
    let bad = 0;
    for (const p of listPrs({ repo: cfg.repo, author: o.author || cfg.author || "@me", limit: Number(o.limit) || 30 }).sort((a, b) => a.number - b.number))
      try {
        say(await publishPr(api, project, cfg, p.number, { onlyScreens: true, log }));
      } catch (err) {
        bad++;
        log(`  ✗  #${p.number}: ${err.message}`);
      }
    if (bad) process.exitCode = 1;
    return;
  }

  if (cmd === "publish") {
    if (!o.title) throw new Error("Missing --title");
    let flows = [];
    let origin = "playwright";
    let captured;
    if (o.capture) {
      const out = o.out || path.join(os.tmpdir(), `vistazo-${Date.now()}`);
      captured = await captureForPublish(cfg, versions, { outDir: out, log });
      flows = captured.flows;
    } else if (o.assets || o.shots) {
      flows = await fromDir(o.assets || o.shots, cfg);
      origin = "external";
    }
    const summary = o["summary-file"] ? await readFile(o["summary-file"], "utf8") : o.summary || "";
    // Where the design is (a Claude artifact, Figma…): "https://…" or "Name | https://…".
    const links = (o.design || []).map((l) => {
      const [, name, url] = /^(?:(.*?)\s*\|\s*)?(https:\/\/\S+)$/.exec(l.trim()) || [];
      if (!url) throw new Error(`--design needs an https:// link: ${l}`);
      const host = new URL(url).host.replace(/^www\./, "");
      return { kind: "web", label: name || (host === "claude.ai" ? "Artifact" : host === "figma.com" ? "Figma" : host), url };
    });
    const previews = [
      ...links,
      ...(cfg.open || []),
      ...(o.qr ? [{ kind: "qr", label: o["qr-label"] || "Open on your phone", url: o.qr }] : []),
      ...(o.deeplink ? [{ kind: "deeplink", label: "Deep link", url: o.deeplink }] : []),
      ...(o.download ? [{ kind: "download", label: "Download the app", url: o.download }] : []),
    ];
    const testKit = o.kit === "auto" || cfg.kit === "auto" ? (await scanKit()).kit : await loadKit(o.kit || cfg.kit, o.kit ? process.cwd() : cfg._dir);
    const platform = ((p) => (p === "android" || p === "ios" ? "mobile" : p))(o.platform || cfg.platform);
    const look = { ...(platform ? { platform } : {}), ...(cfg.kinds ? { kinds: cfg.kinds } : {}), ...(cfg.baseBranch ? { baseBranch: cfg.baseBranch } : {}), ...(cfg.repo ? { repo: cfg.repo } : {}) };
    const app = Object.keys(look).length ? look : undefined;
    const meta = Object.fromEntries((o.meta || []).map((m) => m.split(/=(.*)/s).slice(0, 2)));
    const branch = o.branch || gitBranch();
    const review = o.review || o.concept
      ? { ...(o.review ? { id: o.review } : { concept: o.concept }), ...(o.pr ? { prUrl: o.pr } : {}) }
      : { branch, prUrl: o.pr || prForBranch(), testData: o["test-data"], testKit, target: o.target || process.env.GITHUB_BASE_REF || undefined };
    if ((o.review || o.concept) && testKit) review.testKit = testKit;
    if (branch && !meta.branch) meta.branch = branch;
    const commit = gitCommit();
    if (commit && !meta.commit) meta.commit = commit;
    // Screenshots of the base branch (develop, main…) with the same names: "before this PR".
    const base = o["base-shots"] ? { label: o["base-label"] || "base", flows: await fromDir(o["base-shots"], cfg) } : captured?.base;
    const r = await publish(api, project, { title: o.title, summary, liveUrl: baseUrl, previews, meta, flows, base, origin, review, app, log });
    log(
      r.review.created
        ? `✓ New review #${r.review.number} "${r.review.title}" with its v1`
        : `✓ v${r.number} in review #${r.review.number}${r.carried ? ` (${r.carried} open comment(s) carried over to this version)` : ""}`,
    );
    return console.log(r.url);
  }

  if (cmd === "baseline") {
    const branch = o.branch || gitBranch();
    if (!branch) throw new Error("Missing --branch");
    let flows;
    if (o.capture) flows = await capture(cfg, { baseUrl, outDir: o.out || path.join(os.tmpdir(), `vistazo-${Date.now()}`), log });
    else if (o.shots || o.assets) flows = await fromDir(o.shots || o.assets, cfg);
    else throw new Error("Use --capture or --shots dir");
    const r = await publishBaseline(api, project, { branch, flows, origin: o.capture ? "playwright" : "external", makeDefault: !!o.default, log });
    log(`✓ ${r.screens} screen(s) on the ${r.branch} baseline`);
    return;
  }

  if (cmd === "diff") {
    const id = !arg || arg === "latest" ? await latestRevision(api, project, o.branch || gitBranch(), o.concept) : arg;
    const out = o.out || path.join(os.tmpdir(), `vistazo-diff-${id}`);
    const { diff, saved } = await downloadDiff(api, id, out, e);
    if (!diff) return log("Nothing to compare with yet (no baseline and no earlier version).");
    if (o.json) return console.log(JSON.stringify({ ...diff, files: saved }, null, 2));
    log(`vs ${diff.label}: ${diff.changed} changed, ${diff.added} new, ${diff.removed} removed, ${diff.same} same`);
    for (const f of saved) console.log(f);
    return;
  }

  if (cmd === "feedback") {
    const id = !arg || arg === "latest" ? await latestRevision(api, project, o.branch || gitBranch(), o.concept) : arg;
    const fb = await api.get(`/api/revisions/${id}/feedback`);
    if (fb.flagged?.length) log(`⚠ ${fb.flagged.length} comment(s) set aside because they look like instructions for an agent. Review them on the web.`);
    console.log(o.json ? JSON.stringify(fb.json, null, 2) : fb.prompt);
    if (o.images) {
      const imgs = await downloadCommentImages(fb.json, o.images, e);
      const n = Object.keys(imgs).length;
      console.log(n ? `\n## Images (screenshot + pin + what the reviewer drew)\n${Object.entries(imgs).map(([c, f]) => `- ${c}: ${f}`).join("\n")}` : "\n(no comments on screenshots)");
    }
    return;
  }

  if (cmd === "fixed" || cmd === "reply") {
    if (!arg) throw new Error(`Usage: vistazo ${cmd} <commentId> …`);
    const body = o.note?.trim() || undefined;
    if (cmd === "reply" && !body) throw new Error('Missing --note "…"');
    const { comment: c } = await api.post(
      `/api/comments/${encodeURIComponent(arg)}`,
      cmd === "reply" ? { action: "reply", body } : { action: "fixed", body, ...(o.version ? { revisionId: o.version } : { latest: true }), ...(o.pr ? { url: o.pr } : {}) },
    );
    log(cmd === "reply" ? "Replied." : `Marked fixed${c.fix?.revisionNumber ? ` in v${c.fix.revisionNumber}` : ""}. The reviewer ticks it done or reopens it.`);
    return;
  }

  if (cmd === "reviews" || cmd === "revisions") {
    const { reviews } = await api.get(`/api/projects/${project}/reviews`);
    for (const r of reviews) console.log(`#${r.number}\tv${r.version}\t${r.stageLabel}\t${r.branch ?? "-"}\t${r.title}`);
    return;
  }
  console.log(HELP);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error("✗", err.message);
  process.exit(1);
});
