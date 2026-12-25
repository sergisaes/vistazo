// Talks to your Vistazo (and only to it) so the GitHub page does not have to: which review
// goes with this pull request, and in what state. Sends the repo name and the PR number.
const settings = async () => ({ url: "", ...(await chrome.storage.sync.get("url")) });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === "review") {
    (async () => {
      const { url } = await settings();
      if (!url) return { setup: true };
      try {
        const r = await fetch(`${url}/api/pr?repo=${encodeURIComponent(msg.repo)}&n=${msg.n}`, { credentials: "include" });
        if (r.status === 401) return { url, signIn: true };
        if (!r.ok) return { url, error: `Vistazo answered ${r.status}` };
        return { url, ...(await r.json()) };
      } catch {
        return { url, error: "Vistazo does not answer" };
      }
    })().then(reply);
    return true;
  }
  if (msg.type === "side") {
    // Must run right away: Chrome only opens the panel as part of the click.
    const path = `panel.html?at=${encodeURIComponent(msg.at)}`;
    chrome.sidePanel.setOptions({ tabId: sender.tab.id, path, enabled: true });
    chrome.sidePanel.open({ tabId: sender.tab.id });
  }
  if (msg.type === "options") chrome.runtime.openOptionsPage();
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
