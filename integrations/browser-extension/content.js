// A bar above the pull request: what changes on screen, and the review beside the code.
const PR = /^\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/;
let shown = "";

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
const dot = (cls, n, label) => n > 0 && el("span", { className: "vz-count", title: `${n} ${label}` }, el("i", { className: `vz-dot vz-${cls}` }), `${n} ${label}`);

async function paint() {
  const m = PR.exec(location.pathname);
  const key = m ? `${m[1]}#${m[2]}` : "";
  if (key === shown && (!key || document.getElementById("vistazo-bar"))) return;
  shown = key;
  document.getElementById("vistazo-bar")?.remove();
  if (!m) return;
  const at = m[0];
  const r = await chrome.runtime.sendMessage({ type: "review", repo: m[1], n: Number(m[2]) });
  if (shown !== key || document.getElementById("vistazo-bar")) return;
  const bar = el("div", { id: "vistazo-bar" }, el("b", {}, "Vistazo"));
  const rv = r.found?.review;
  if (r.setup) bar.append(el("button", { onclick: () => chrome.runtime.sendMessage({ type: "options" }) }, "Connect"));
  else if (r.error) bar.append(el("span", {}, r.error));
  else if (r.signIn) bar.append(el("a", { href: r.url, target: "_blank", rel: "noopener" }, "Sign in"));
  else if (!rv) bar.append(el("span", {}, "No visual review yet"), el("code", {}, `vistazo pr ${m[2]}`));
  else {
    const d = rv.diff;
    bar.append(
      el("span", { className: `vz-state vz-is-${rv.stage}` }, rv.waiting ? "No screenshots yet" : rv.stageLabel),
      ...[d && dot("changed", d.changed, "changed"), d && dot("new", d.added, "new"), d && dot("gone", d.removed, "removed"), dot("open", rv.open, rv.open === 1 ? "comment" : "comments")].filter(Boolean),
      el("span", { className: "vz-gap" }),
      el("button", { onclick: () => chrome.runtime.sendMessage({ type: "side", at }) }, "Open beside"),
      el("a", { className: "vz-main", href: `${r.url}${at}`, target: "_blank", rel: "noopener" }, "Open review"),
    );
  }
  const home = document.querySelector("#partial-discussion-header, [data-testid='pull-request-header'], main") ?? document.body;
  home.prepend(bar);
}
paint();
// GitHub changes page without loading it again.
new MutationObserver(() => {
  clearTimeout(paint.t);
  paint.t = setTimeout(paint, 250);
}).observe(document.documentElement, { childList: true, subtree: true });
chrome.storage.onChanged.addListener(() => ((shown = "?"), paint()));
