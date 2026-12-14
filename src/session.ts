// Chrome extension pages and the service worker share this origin and Web Lock.
export const timeout = 300_000;
type Session = { key: string; until: number; principal: string };
const serial = <T>(action: () => Promise<T>) =>
  navigator.locks.request("kitpass-session", action);
const read = () =>
  chrome.storage.session.get<{
    session?: Session;
    epoch?: string;
    locked?: boolean;
  }>(["session", "epoch", "locked"]);
const channel = new BroadcastChannel("kitpass-lock");
let closed = false;
let closing = false;
let epoch: string | undefined;
function closePage() {
  if (closed || typeof document === "undefined") return;
  closed = true;
  document.body.replaceChildren();
  location.reload();
}
if (typeof document !== "undefined") {
  channel.onmessage = closePage;
  window.addEventListener("pagehide", () => {
    closed = true;
    document.body.replaceChildren();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
}
export function active() {
  if (closed || closing) throw Error();
}
export async function lock(expiredOnly = false) {
  if (!expiredOnly && typeof document !== "undefined") closing = true;
  if (location.protocol === "chrome-extension:") {
    const locked = await serial(async () => {
      const { session } = await read();
      if (expiredOnly && !session) {
        closePage();
        return false;
      }
      if (expiredOnly && session && session.until > Date.now()) return false;
      if (typeof document !== "undefined") closing = true;
      await chrome.storage.session.set({
        session: null,
        locked: true,
        epoch: crypto.randomUUID(),
      });
      return true;
    });
    if (!locked) return;
  }
  channel.postMessage("lock");
  closePage();
}
// A browser sign-in can change the Member for every extension surface.
export async function beforeSignIn() {
  active();
  await serial(async () => {
    active();
    epoch = crypto.randomUUID();
    await chrome.storage.session.set({ session: null, locked: true, epoch });
    await chrome.alarms.clear("lock");
    channel.postMessage("lock");
  });
  active();
}
export async function resume(principal: string) {
  if (location.protocol !== "chrome-extension:") return;
  return serial(async () => {
    const state = await read();
    active();
    epoch = state.epoch;
    if (
      state.session &&
      state.session.principal === principal &&
      state.session.until > Date.now()
    )
      return state.session.key;
    if (state.session)
      await chrome.storage.session.set({ session: null, locked: true });
    if (principal === "native" && (state.locked || state.session)) return null;
  });
}
export async function remember(key: string, principal: string, renew = false) {
  active();
  if (location.protocol !== "chrome-extension:") return;
  await serial(async () => {
    const state = await read();
    active();
    if (
      state.epoch !== epoch ||
      (renew &&
        (state.session?.key !== key ||
          state.session.principal !== principal ||
          state.session.until <= Date.now()))
    ) {
      closePage();
      throw Error();
    }
    const until = Date.now() + timeout;
    await chrome.alarms.create("lock", { when: until });
    await chrome.storage.session.set({
      locked: false,
      session: { key, principal, until },
    });
  });
}
