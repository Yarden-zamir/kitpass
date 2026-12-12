import { request, type Write } from "./kitshn";
declare const KITPASS_ORIGIN: string;

// Kitshn accepts writes only from the site's own origin. The relay handles ciphertext only.
async function relay(write?: Write) {
  const url = KITPASS_ORIGIN + "/bridge.html";
  const atBridge = (href?: string) =>
    href === url || href === KITPASS_ORIGIN + "/bridge";
  const tab = await chrome.tabs.create({ url, active: false });
  const tabId = tab.id!;
  try {
    for (let count = 0; count < 100; count++) {
      const current = await chrome.tabs.get(tabId);
      if (current.status === "complete" && atBridge(current.url)) {
        const [answer] = await chrome.scripting.executeScript({
          target: { tabId },
          func: request,
          args: write ? [KITPASS_ORIGIN, write] : [KITPASS_ORIGIN],
        });
        return answer.result;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw Error();
  } finally {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (atBridge(current?.url)) await chrome.tabs.remove(tabId);
  }
}
chrome.runtime.onMessage.addListener((payload, sender, reply) => {
  if (
    !sender.url?.startsWith(chrome.runtime.getURL("index.html")) ||
    payload?.type !== "sync"
  )
    return;
  relay(payload.write).then(reply, () => reply(null));
  return true;
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "lock") return;
  const { session } = await chrome.storage.session.get<{
    session?: { key: string; until: number };
  }>("session");
  if (session && session.until <= Date.now())
    await chrome.storage.session.remove("session");
});
