import type { ManagedView } from "./browser";
import type { FinderPosition } from "./finder";

// Chrome extension pages and the service worker share this origin and Web Lock.
export const timeout = 300_000;
export type LoginIndex = Pick<
  ManagedView,
  "scope" | "passkey" | "owner" | "items"
>;
type Session = {
  key: string;
  until: number;
  principal: string;
  view?: LoginIndex;
  // A hint to recheck Kitshn, independent of the login vault's access.
  catalogProof?: boolean;
  revision?: string;
};
// Keep only the labels that the finder needs, in extension session memory.
function index({ scope, passkey, owner, items }: LoginIndex): LoginIndex {
  return {
    scope,
    passkey,
    owner,
    items: items.map(({ id, name, username, origin, favorite }) => ({
      id,
      name,
      username,
      origin,
      favorite,
      note: "",
    })),
  };
}
const serial = <T>(action: () => Promise<T>) =>
  navigator.locks.request("kitpass-session", action);
const read = () =>
  chrome.storage.session.get<{
    session?: Session;
    epoch?: string;
    locked?: boolean;
    confirmation?: Confirmation | null;
  }>(["session", "epoch", "locked", "confirmation"]);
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
// Call under the shared lock. Only a completed idle cleanup can retire
// the deadline. A delayed reply must never revive an expired draft.
async function clearSession(idle?: Session) {
  if (typeof document !== "undefined") closing = true;
  await chrome.storage.session.set({
    confirmation: null,
    session:
      idle && (idle.view || idle.catalogProof) ? { ...idle, until: 0 } : null,
    locked: !idle,
    epoch: crypto.randomUUID(),
  });
  channel.postMessage("lock");
  closePage();
}
export async function lock(expiredOnly = false) {
  if (!expiredOnly && typeof document !== "undefined") closing = true;
  if (location.protocol === "chrome-extension:") {
    return serial(async () => {
      const { session } = await read();
      if (expiredOnly && !session) {
        closePage();
        return;
      }
      if (
        expiredOnly &&
        session &&
        (!session.until || session.until > Date.now())
      )
        return;
      await clearSession(
        expiredOnly && session?.principal === "native" ? session : undefined,
      );
    });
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
    await chrome.storage.session.set({
      session: null,
      locked: true,
      epoch,
      confirmation: null,
    });
    await chrome.alarms.clear("lock");
    channel.postMessage("lock");
  });
  active();
}
// A popup closes when its tab opens. Only an opaque one-use nonce belongs
// in the URL. Discard the search on lock, expiry, or a different viewer.
type Confirmation = {
  nonce: string;
  viewer: string;
  position: FinderPosition;
  until: number;
};
export async function confirmInTab(viewer: string, position: FinderPosition) {
  const nonce = crypto.randomUUID();
  await serial(async () => {
    const state = await read();
    active();
    if (
      state.locked ||
      state.epoch !== epoch ||
      state.session?.principal !== "native"
    )
      throw Error();
    const confirmation: Confirmation = {
      nonce,
      viewer,
      position,
      until: Date.now() + 30_000,
    };
    await chrome.storage.session.set({ confirmation });
  });
  try {
    await chrome.tabs.create({
      url: chrome.runtime.getURL("index.html?full&confirm=" + nonce),
    });
  } catch (error) {
    await takeConfirmation(nonce);
    throw error;
  }
}
export async function takeConfirmation(nonce: string) {
  return serial(async () => {
    const { confirmation, locked, epoch: current } = await read();
    if (!confirmation || confirmation.nonce !== nonce) return;
    await chrome.storage.session.remove("confirmation");
    active();
    if (!locked && current === epoch && confirmation.until > Date.now())
      return confirmation;
  });
}
export async function resume(principal: string) {
  if (location.protocol !== "chrome-extension:") return;
  return serial(async () => {
    const state = await read();
    active();
    epoch = state.epoch;
    const { confirmation } = state;
    if (confirmation && confirmation.until <= Date.now())
      await chrome.storage.session.remove("confirmation");
    if (
      state.session &&
      state.session.principal === principal &&
      (state.session.until > Date.now() || principal === "native")
    )
      return state.session;
    const hardLock =
      state.locked || (state.session && state.session.principal !== "native");
    if (state.session) {
      await chrome.storage.session.set({ session: null, locked: !!hardLock });
    }
    if (principal === "native" && hardLock) return null;
  });
}
// Read the most recent labels, even when this tab predates the popup that
// opened the vault. Only resume() at startup can adopt another lock epoch.
export async function nativeSession() {
  return serial(async () => {
    const state = await read();
    active();
    if (state.epoch !== epoch) {
      closePage();
      throw Error();
    }
    return state.session?.principal === "native" ? state.session : undefined;
  });
}
export async function remember(
  key: string,
  principal: string,
  renew = false,
  view?: LoginIndex,
  expected?: { passive?: boolean; strong?: boolean; revision?: string },
) {
  active();
  if (location.protocol !== "chrome-extension:") return;
  return serial(async () => {
    const state = await read();
    active();
    const native = principal === "native";
    if (
      state.epoch !== epoch ||
      (renew &&
        (state.session?.principal !== principal ||
          (!native &&
            (state.session.key !== key || state.session.until <= Date.now()))))
    ) {
      closePage();
      throw Error();
    }
    if (
      native &&
      state.session?.principal === "native" &&
      state.session.until &&
      state.session.until <= Date.now()
    ) {
      await clearSession(state.session);
      throw Error();
    }
    // A delayed read must not replace labels from a newer open or edit.
    if (expected && state.session?.revision !== expected.revision) return false;
    const passive = native && expected?.passive;
    const until = passive ? (state.session?.until ?? 0) : Date.now() + timeout;
    if (renew && state.session && until - state.session.until < 5000) return;
    if (!passive) await chrome.alarms.create("lock", { when: until });
    // A popup can open a vault while a second tab is still on the finder.
    if (renew && state.session) {
      await chrome.storage.session.set({
        session: { ...state.session, until },
      });
      return;
    }
    const catalogProof =
      expected?.strong ?? (view?.passkey || !!state.session?.catalogProof);
    // Discovery reuses the exact revision it verified. If access is
    // unchanged it cannot supply newer labels or invalidate a pending open.
    if (
      native &&
      expected?.strong !== undefined &&
      state.session?.principal === principal &&
      state.session.key === key &&
      state.session.catalogProof === catalogProof
    ) {
      if (!passive)
        await chrome.storage.session.set({
          session: { ...state.session, until },
        });
      return true;
    }
    const summary = view && index(view);
    const metadata = native
      ? {
          revision: crypto.randomUUID(),
          catalogProof,
        }
      : {};
    await chrome.storage.session.set({
      locked: false,
      session: {
        key,
        principal,
        until,
        ...metadata,
        ...(summary ? { view: summary } : {}),
      },
    });
    return true;
  });
}
