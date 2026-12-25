chrome.storage.sync.get("url").then(({ url }) => {
  const at = new URLSearchParams(location.search).get("at") ?? "";
  if (!url) return document.body.append(Object.assign(document.createElement("p"), { textContent: "Connect Vistazo in the extension's options." }));
  document.body.append(Object.assign(document.createElement("iframe"), { src: `${url}${/^\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(at) ? at : "/app"}`, title: "Vistazo", allow: "clipboard-write" }));
});
