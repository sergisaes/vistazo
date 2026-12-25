const input = document.getElementById("url"), msg = document.getElementById("msg");
chrome.storage.sync.get("url").then(({ url }) => (input.value = url ?? ""));
document.querySelector("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { origin, protocol, hostname } = new URL(input.value);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname)) return (msg.textContent = "It must be an https:// address.");
  // Access to that one address, asked for now and not at install.
  const ok = await chrome.permissions.request({ origins: [`${protocol}//${hostname}/*`] });
  if (!ok) return (msg.textContent = "Without that permission it cannot read your reviews.");
  await chrome.storage.sync.set({ url: origin });
  msg.textContent = "Connected. Open any pull request.";
});
