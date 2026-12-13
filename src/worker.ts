import { lock } from "./session";
import { request, type Write } from "./kitshn";
declare const KITPASS_NATIVE_VAULT: boolean;
declare const KITPASS_STRONG: boolean;
declare const KITPASS_CARD_MODE: boolean;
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
          args: [
            KITPASS_ORIGIN,
            write ?? null,
            null,
            KITPASS_CARD_MODE,
            KITPASS_STRONG,
          ],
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
    KITPASS_NATIVE_VAULT ||
    sender.id !== chrome.runtime.id ||
    !["index.html", "index.html?full"].some(
      (path) => sender.url === chrome.runtime.getURL(path),
    ) ||
    payload?.type !== "sync"
  )
    return;
  relay(payload.write).then(reply, () => reply(null));
  return true;
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "lock") void lock(true);
});
chrome.idle.onStateChanged.addListener((state) => {
  if (state === "locked") void lock();
});
