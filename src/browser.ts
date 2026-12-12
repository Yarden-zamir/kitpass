import { site, secure, Problem, check, type Login } from "./model";
import { request, store } from "./kitshn";
declare const KITPASS_ORIGIN: string;
export const extension = location.protocol === "chrome-extension:";
export const popup = extension && !location.search;
export const server = extension ? KITPASS_ORIGIN : location.origin;
export const sync = store(async (write) => {
  if (!extension) return request(server, write);
  const result = await chrome.runtime.sendMessage({ type: "sync", write });
  check(result, "Open the Kitshn site, sign in, and retry.");
  return result;
});

export const timeout = 300_000;
export async function remember(key: string) {
  if (!extension) return;
  const until = Date.now() + timeout;
  await chrome.storage.session.set({ session: { key, until } });
  await chrome.alarms.create("lock", { when: until });
}
export async function resume() {
  if (!extension) return;
  const { session } = await chrome.storage.session.get<{
    session?: { key: string; until: number };
  }>("session");
  if (session && session.until > Date.now()) return session.key as string;
  if (session) await chrome.storage.session.remove("session");
}
export async function target() {
  if (!popup) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !tab.id) return;
  try {
    const origin = site(tab.url);
    if (secure(origin) && origin !== server) return { id: tab.id, origin };
  } catch {}
}
export type Target = NonNullable<Awaited<ReturnType<typeof target>>>;

// This function runs in Chrome's isolated world, only after an explicit popup action.
function form(origin: string, fill?: { username: string; password: string }) {
  if (window !== window.top || location.origin !== origin || !isSecureContext)
    return;
  const visible = (field: HTMLInputElement) =>
    !field.disabled &&
    !field.readOnly &&
    field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    field.getBoundingClientRect().width > 4 &&
    field.getBoundingClientRect().height > 4;
  const passwords = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ).filter(visible);
  if (passwords.length !== 1) return;
  const password = passwords[0];
  const owner = password.form;
  const safe = () =>
    !owner ||
    (owner.method === "post" &&
      new URL(owner.action, location.href).origin === origin &&
      Array.from(owner.elements).every(
        (button) =>
          (!button.hasAttribute("formaction") ||
            new URL(button.getAttribute("formaction")!, location.href)
              .origin === origin) &&
          (!button.hasAttribute("formmethod") ||
            button.getAttribute("formmethod")?.toLowerCase() === "post"),
      ));
  if (!safe() || (fill && password.autocomplete === "new-password")) return;
  const candidates = Array.from(document.querySelectorAll("input")).filter(
    (i) =>
      i.form === owner &&
      ["text", "email", "tel"].includes(i.type) &&
      visible(i),
  );
  const username =
    candidates.find(
      (i) => i.autocomplete === "username" || i.type === "email",
    ) ??
    candidates
      .filter(
        (i) =>
          i.compareDocumentPosition(password) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      )
      .at(-1);
  if (!fill)
    return { username: username?.value ?? "", password: password.value };
  function set(field: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (username) set(username, fill.username);
  if (
    !password.isConnected ||
    !visible(password) ||
    password.type !== "password" ||
    password.form !== owner ||
    !safe()
  )
    return;
  set(password, fill.password);
  return { username: "", password: "" };
}
export async function access(page: Target, login?: Login) {
  const active = await target();
  check(
    active?.id === page.id &&
      active.origin === page.origin &&
      (!login || login.origin === page.origin),
    "The active site changed. Reopen Kitpass.",
  );
  try {
    const [answer] = await chrome.scripting.executeScript({
      target: { tabId: page.id, frameIds: [0] },
      func: form,
      args: login
        ? [page.origin, { username: login.username, password: login.password }]
        : [page.origin],
    });
    if (answer.result) return answer.result;
  } catch {}
  throw new Problem(
    "Open a secure page with one visible password field and a same-origin POST form.",
  );
}
