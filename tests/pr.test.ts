import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { blankPng } from "../cli/lib/devices.mjs";
import { globRe } from "../cli/lib/globs.mjs";
import { impact, screenName, visible } from "../cli/lib/impact.mjs";
import { fromMaestro } from "../cli/lib/maestro.mjs";
import { digestOf, fetchImage, shotsInBody, summaryOf, testsOf } from "../cli/lib/pr.mjs";
import * as shots from "../cli/lib/shots.mjs";

// The CLI is plain JS: say here what these take and give.
type Shot = { title: string; before?: boolean; file: string; branch: string; note?: string };
type Flow = { steps: { key: string; notes?: string }[] };
const { record, shotsDir } = shots;
const addShot = shots.addShot as unknown as (cfg: object, s: Shot) => Promise<{ pair: boolean }>;
const flowsFromShots = shots.flowsFromShots as unknown as (dir: string) => Promise<{ flows: Flow[]; base: Flow[] }>;

const tmp = async (f: (d: string) => Promise<void>) => {
  const d = await mkdtemp(path.join(os.tmpdir(), "vz-"));
  const was = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = d;
  try {
    await f(d);
  } finally {
    if (was === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = was;
    await rm(d, { recursive: true, force: true });
  }
};

test("PR description: a Before/After table gives screens with both sides", () => {
  const s = shotsInBody(`## Screenshots\n\n| Screen | Before | After |\n|---|---|---|\n| Cart | <img src="https://github.com/user-attachments/assets/a"> | <img src="https://github.com/user-attachments/assets/b"> |\n| Menu | | ![](https://github.com/user-attachments/assets/c) |`);
  assert.deepEqual(s.map((x: { title: string; before?: string; after?: string }) => [x.title, x.before?.slice(-1), x.after?.slice(-1)]), [
    ["Cart", "a", "b"],
    ["Menu", undefined, "c"],
  ]);
});

test("PR description: Before and After as headings are paired; badges are not screens", () => {
  const s = shotsInBody(`![ci](https://img.shields.io/x.svg)\n### Before\n![](https://x/1.png)\n### After\n![](https://x/2.png)`);
  assert.equal(s.length, 1);
  assert.equal(s[0].before, "https://x/1.png");
  assert.equal(s[0].after, "https://x/2.png");
});

test("PR description: the summary skips links and lists; unticked boxes are the tests", () => {
  const body = "## Summary\nThe cart shows **two decimals**.\nhttps://tracker/1\n\n## How to test\n- [ ] Open the cart\n- [x] Types pass\n";
  assert.equal(summaryOf(body), "The cart shows two decimals.");
  assert.deepEqual(testsOf(body), [{ title: "Open the cart" }]);
});

test("images are only downloaded from GitHub", () => {
  for (const u of ["https://evil.example/a.png", "http://localhost/a.png", "file:///etc/passwd", "https://github.com.evil.example/user-attachments/assets/x"]) assert.equal(fetchImage(u, { repo: "a/b", number: 1 }, "."), null);
});

test("digest: same screenshots, same digest", () => {
  assert.equal(digestOf(["a", "b"]), digestOf(["a", "b"]));
  assert.notEqual(digestOf(["a", "b"]), digestOf(["a", "c"]));
});

test("impact: a change climbs to the first screen; next to it counts as edited", () => {
  const files = new Map([
    ["src/features/cart/screens/CartScreen.tsx", 'import { Row } from "../components/Row";\nimport { Button } from "../../../ui/Button";'],
    ["src/features/cart/components/Row.tsx", "export const Row = 1;"],
    ["src/features/menu/screens/MenuScreen.tsx", 'import { Button } from "../../../ui/Button";\nimport "../../cart/screens/CartScreen";'],
    ["src/ui/Button.tsx", "export const Button = 1;"],
  ]);
  const row = impact(files, ["src/features/cart/components/Row.tsx"]);
  assert.deepEqual(row.screens.map((s: { name: string; direct: boolean }) => [s.name, s.direct]), [["Cart", true]]);
  const button = impact(files, ["src/ui/Button.tsx"]);
  assert.deepEqual(button.screens.map((s: { name: string; direct: boolean }) => [s.name, s.direct]).sort(), [["Cart", false], ["Menu", false]]);
});

test("screen names, globs and what can be seen", () => {
  assert.equal(screenName("src/orders/OrderDetailScreen.tsx"), "Order detail");
  assert.equal(screenName("src/app/(shop)/cart/page.tsx"), "Cart");
  assert.ok(globRe("src/**/{screens,Screens}/*.tsx").test("src/a/Screens/X.tsx"));
  assert.ok(visible(["src/A.tsx"]));
  assert.ok(!visible(["api/a.ts", "README.md"]));
});

test("blankPng: black is a secure surface, a dark screen with text is not", async () => {
  const black = await sharp({ create: { width: 200, height: 400, channels: 4, background: "#000" } }).png().toBuffer();
  const text = await sharp(black).composite([{ input: Buffer.from('<svg width="200" height="400"><rect x="20" y="150" width="160" height="40" fill="#ddd"/></svg>') }]).png().toBuffer();
  assert.equal(blankPng(black), true);
  assert.equal(blankPng(text), false);
  assert.equal(blankPng(Buffer.from("nope")), false);
});

test("shots: before and now with the same name are one screen; taking it again replaces it", () =>
  tmp(async (d) => {
    const cfg = { project: "p", _dir: d };
    const img = path.join(d, "a.png");
    await writeFile(img, "x");
    await addShot(cfg, { title: "Cart", before: true, file: img, branch: "b" });
    const r = await addShot(cfg, { title: "Cart", file: img, branch: "b", note: "Two decimals" });
    await addShot(cfg, { title: "Cart", file: img, branch: "b" });
    assert.ok(r.pair);
    const f = await flowsFromShots(shotsDir(cfg, "b"));
    assert.equal(f.flows[0].steps.length, 1);
    assert.equal(f.flows[0].steps[0].notes, "Two decimals");
    assert.equal(f.base[0].steps[0].key, f.flows[0].steps[0].key);
  }));

test("record: one shot per screen that settles, not per look", () =>
  tmp(async (d) => {
    const seq = ["Menu", "Menu", "Menu", "Cart", "Cart", "Menu", "Menu"];
    let i = 0;
    const device = {
      texts: async () => [{ t: seq[Math.min(i++, seq.length - 1)], x: 0, y: 0.1, w: 0.5, h: 0.05 }],
      screenshot: (f: string) => writeFile(f, "x"),
    };
    const n = await record({ project: "p", _dir: d }, { seconds: 0.3, every: 5, device, log: () => {} } as never);
    assert.equal(n, 2);
  }));

test("maestro: a run folder becomes flows, in the order of the test", () =>
  tmp(async (d) => {
    await mkdir(path.join(d, "flows"));
    await mkdir(path.join(d, "run"));
    await writeFile(path.join(d, "flows", "login.yaml"), 'name: Sign in\n---\n- assertVisible:\n    id: "screen:LoginScreen"\n- takeScreenshot: login-01-empty\n- takeScreenshot: login-02-email-only\n');
    for (const n of ["login-02-email-only", "login-01-empty"]) await writeFile(path.join(d, "run", `${n}.png`), "x");
    const f = (await fromMaestro(path.join(d, "run"), path.join(d, "flows")))!;
    assert.equal(f[0].title, "Sign in");
    assert.deepEqual(f[0].steps.map((s: { title: string; source?: string }) => [s.title, s.source]), [["Empty", "LoginScreen"], ["Email only", "LoginScreen"]]);
  }));
