import { active as checkActive } from "./session";
import {
  site,
  secure,
  Problem,
  check,
  type Login,
  type LoginSummary,
} from "./model";
import { request, store, StaleVault } from "./kitshn";
declare const KITPASS_STRONG: boolean;
declare const KITPASS_NATIVE_VAULT: boolean;
export const nativeVault = KITPASS_NATIVE_VAULT;
export type ManagedView = {
  scope: string;
  stamp: string;
  owner: boolean;
  restoring: boolean;
  name: string;
  member: string;
  readers: string[];
  passkey: boolean;
  items: LoginSummary[];
  selected?: string;
};
export class AuthNeeded extends Problem {
  constructor(
    public method: "login" | "passkey",
    message: string,
  ) {
    super(message);
  }
}
export class LinkUnavailable extends Problem {}
export async function native<T>(
  action: string,
  fields: object = {},
): Promise<T> {
  checkActive();
  let result;
  try {
    result = await chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
      action: "vault." + action,
      ...fields,
    });
  } catch (error) {
    if (
      action !== "status" &&
      action !== "open" &&
      action !== "account" &&
      action !== "home"
    )
      throw new StaleVault("Kitpass disconnected.");
    const detail = error instanceof Error ? error.message : String(error ?? "");
    if (/forbidden/i.test(detail))
      throw new LinkUnavailable(
        "Check the Chrome link in Kitpass desktop. This extension ID is not authorized — open “Need a link ID?” below if you loaded another folder.",
      );
    throw new LinkUnavailable("Check the Chrome link in Kitpass desktop.");
  }
  checkActive();
  if (result?.auth) throw new AuthNeeded(result.auth, result.error);
  if (result?.lock) throw new StaleVault(result.error);
  check(result && !result.error, result?.error || "Check Kitshn access.");
  if (action === "status" || action === "open" || action === "home")
    check(
      !KITPASS_STRONG ||
        (action === "home" ? result.connection?.passkey : result.passkey),
      "Choose a vault with a passkey session in Kitpass desktop.",
    );
  return result;
}
declare const KITPASS_CARD_MODE: boolean;
declare const KITPASS_ORIGIN: string;
export const extension = location.protocol === "chrome-extension:";
export const popup = extension && !location.search;
export const server = extension ? KITPASS_ORIGIN : location.origin;
export const signIn =
  server + (KITPASS_STRONG ? "/_kitshn/login/passkey" : "/_kitshn/login");
export const sync = store(async (write) => {
  checkActive();
  if (!extension)
    return request(server, write, undefined, KITPASS_CARD_MODE, KITPASS_STRONG);
  const result = await chrome.runtime.sendMessage({ type: "sync", write });
  check(result, "Open the Kitshn site, sign in, and retry.");
  return result;
});

export async function target() {
  if (!popup) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !tab.id) return;
  try {
    const origin = site(tab.url);
    if (secure(origin) && (nativeVault || origin !== server))
      return { id: tab.id, origin };
  } catch {}
}
export type Target = NonNullable<Awaited<ReturnType<typeof target>>>;

// This function runs in Chrome's isolated world, only after an explicit popup action.
function form(origin: string, fill?: { username: string; password: string }) {
  if (window !== window.top || location.origin !== origin || !isSecureContext)
    return;
  const visible = (field: HTMLInputElement) =>
    !field.matches(":disabled") &&
    !field.readOnly &&
    field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    field.getBoundingClientRect().width > 4 &&
    field.getBoundingClientRect().height > 4;
  const hasToken = (input: HTMLInputElement, value: string) =>
    input.autocomplete.toLowerCase().split(/\s+/).includes(value);
  // Resolve submit overrides against the document base, just as the browser does.
  function inspect() {
    const inputs = Array.from(document.querySelectorAll("input"));
    const passwords = inputs.filter((i) => i.type === "password" && visible(i));
    if (passwords.length !== 1) return;
    const password = passwords[0],
      owner = password.form;
    if (
      !owner ||
      owner.method !== "post" ||
      (fill && hasToken(password, "new-password"))
    )
      return;
    const local = (action: string) => {
      const url = new URL(action || location.href, document.baseURI);
      return url.origin === origin && !url.username && !url.password;
    };
    if (typeof owner.action !== "string" || !local(owner.action)) return;
    for (const button of document.querySelectorAll("input,button")) {
      if (
        !(
          button instanceof HTMLButtonElement ||
          button instanceof HTMLInputElement
        ) ||
        button.form !== owner
      )
        continue;
      if (
        (button.hasAttribute("formaction") && !local(button.formAction)) ||
        (button.hasAttribute("formmethod") && button.formMethod !== "post")
      )
        return;
    }
    const fields = inputs.filter(
      (i) =>
        i.form === owner &&
        ["text", "email", "tel"].includes(i.type) &&
        visible(i) &&
        !hasToken(i, "one-time-code"),
    );
    const marked = fields.filter((i) => hasToken(i, "username"));
    const candidates = marked.length ? marked : fields;
    if (candidates.length > 1) return;
    return { password, username: candidates[0] };
  }
  const match = inspect();
  if (!match) return;
  const { password, username } = match;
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
  const current = inspect();
  if (
    current?.password !== password ||
    current.username !== username ||
    (username && username.value !== fill.username)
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
    checkActive();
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
