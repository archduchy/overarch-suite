// Relays messages from content.js to the local receiver (127.0.0.1 only) and
// closes the scrape tab when asked. Nothing else.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.op === "close") {
        if (sender.tab && sender.tab.id !== undefined) chrome.tabs.remove(sender.tab.id);
        sendResponse({ ok: true });
        return;
      }
      const port = Number(msg.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        sendResponse({ ok: false, error: "bad port" });
        return;
      }
      const url = "http://127.0.0.1:" + port + msg.path;
      const init = msg.op === "post" ? { method: "POST", body: msg.body } : {};
      const r = await fetch(url, init);
      sendResponse({ ok: r.ok, status: r.status, body: await r.text() });
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
  })();
  return true; // async response
});
