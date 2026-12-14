import type { Target } from "./browser";
import { target } from "./browser";
import { check, Problem } from "./model";
import { active } from "./session";
import { contactFields, type Usage } from "./contact";

export type FieldTarget = Readonly<
  Target & { documentId: string; token: string; label: string }
>;

export type FormTarget = Readonly<
  Target & {
    documentId: string;
    token: string;
    fields: string[];
    usage: Record<string, Usage>;
  }
>;

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type FieldRequest =
  | { kind: "field"; value?: string }
  | { kind: "form"; tokens: string[]; entries?: [string, string][] };

// Chrome serializes this whole function. Keep the element in the extension's
// isolated world. A page can copy a selector or DOM attribute to a replacement.
function pageFields(origin: string, token: string, request: FieldRequest) {
  type Contact = { element: Control; identity: string; empty: boolean };
  const state = window as Window & {
    kitpassField?: {
      token: string;
      element: Control;
      form: HTMLFormElement | null;
      destination: string;
    };
    kitpassForm?: {
      token: string;
      form: HTMLFormElement;
      destination: string;
      fields: Map<string, Contact>;
    };
  };
  const previous = state.kitpassField;
  const preview = state.kitpassForm;
  if (request.kind === "field") {
    if (request.value !== undefined && previous?.token !== token) return;
    delete state.kitpassField;
  } else {
    if (request.entries && preview?.token !== token) return;
    delete state.kitpassForm;
  }
  if (
    window !== window.top ||
    location.origin !== origin ||
    !isSecureContext ||
    document.visibilityState !== "visible"
  )
    return;

  const visibility = { checkOpacity: true, checkVisibilityCSS: true };
  const blocked =
    '[hidden], [inert], [aria-disabled="true" i], [aria-readonly="true" i], [aria-hidden="true" i]';
  function emptyChoice(element: HTMLSelectElement) {
    const choice = element.querySelector("option:checked");
    return !choice || choice.matches('option[value=""]');
  }
  function available(option: HTMLOptionElement) {
    return (
      !!option.value && !option.matches(":disabled") && !option.closest(blocked)
    );
  }
  // Address menus often use a short code for the value and a full name
  // for the label. Only a unique match can select an option.
  function optionIndex(element: HTMLSelectElement, value: string) {
    const wanted = value.trim().toLowerCase();
    let index = -1;
    for (const option of element.options) {
      if (!wanted || !available(option)) continue;
      if (
        option.value.trim().toLowerCase() !== wanted &&
        option.label.trim().toLowerCase() !== wanted
      )
        continue;
      if (index !== -1) return -1;
      index = option.index;
    }
    return index;
  }
  function ordinary(element: Element | null, key?: string) {
    if (
      !(
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement
      ) ||
      (element instanceof HTMLInputElement &&
        !["text", "email", "tel", "search", "url"].includes(
          element.getAttribute("type")?.toLowerCase() || "text",
        )) ||
      element.matches(":disabled, [readonly]") ||
      (!(element instanceof HTMLSelectElement) &&
        element.matches(":read-only")) ||
      element.closest(blocked) ||
      !element.checkVisibility(visibility) ||
      getComputedStyle(element).getPropertyValue("-webkit-text-security") !==
        "none"
    )
      return;
    const menu = element instanceof HTMLSelectElement;
    if (menu) {
      const token = element.autocomplete.split(" ").at(-1);
      if (
        element.multiple ||
        element.size > 1 ||
        !token ||
        !(
          token === "country" ||
          token === "country-name" ||
          token.startsWith("address-level")
        ) ||
        (!key && !emptyChoice(element))
      )
        return;
    }
    const box = element.getBoundingClientRect();
    if (
      box.width <= 4 ||
      box.height <= 4 ||
      document.elementFromPoint(
        (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2,
        (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2,
      ) !== element
    )
      return;

    // The DOM autocomplete property can drop invalid combinations of tokens.
    const autocomplete = element.getAttribute("autocomplete") ?? "";
    const tokens = autocomplete.toLowerCase().split(/\s+/);
    if (
      tokens.some(
        (t) =>
          t.startsWith("cc-") ||
          t.startsWith("transaction-") ||
          [
            "one-time-code",
            "current-password",
            "new-password",
            "webauthn",
          ].includes(t),
      )
    )
      return;
    // Read only the caption for this field. A label can wrap other controls,
    // and a textarea's textContent can contain its initial value.
    function caption(node: Node): string {
      if (node instanceof Text) return node.data;
      if (
        !(node instanceof HTMLElement) ||
        node.isContentEditable ||
        !node.matches("label, span, b, strong, em, i, small, div, p")
      )
        return "";
      return Array.from(node.childNodes, caption).join(" ");
    }
    const hints = [
      element.id,
      element.name,
      menu ? "" : element.placeholder,
      element.title,
      element.getAttribute("aria-label"),
      element.getAttribute("aria-labelledby"),
      autocomplete,
      ...Array.from(element.labels ?? [], caption),
      ...Array.from(element.ariaLabelledByElements ?? [], caption),
    ];
    if (key && hints.some(login)) return "login";
    const description = hints
      .join(" ")
      .normalize("NFKC")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase();
    const words = description.split(/[^a-z]+/);
    const compact = words.join("");
    if (
      words.some((word) =>
        [
          "pin",
          "otp",
          "totp",
          "mfa",
          "cc",
          "pan",
          "pwd",
          "pass",
          "csc",
        ].includes(word),
      ) ||
      [
        "password",
        "passwd",
        "passcode",
        "passphrase",
        "passkey",
        "onetime",
        "verificationcode",
        "securitycode",
        "authcode",
        "smscode",
        "recoverycode",
        "secret",
        "token",
        "payment",
        "card",
        "ccnum",
        "cvv",
        "cvc",
        "iban",
        "accountnumber",
        "routingnumber",
      ].some((hint) => compact.includes(hint)) ||
      description.includes("2fa") ||
      (key &&
        (compact.includes("apikey") ||
          (words.includes("code") &&
            ![
              "postal-code",
              "country",
              "tel-country-code",
              "tel-area-code",
            ].includes(key))))
    )
      return;
    return {
      element,
      tokens,
      identity: JSON.stringify([
        element.type,
        hints,
        menu
          ? Array.from(element.options, (option) => [
              option.value,
              option.label,
              available(option),
            ])
          : [
              element.minLength,
              element.maxLength,
              element.getAttribute("pattern"),
            ],
      ]),
    };
  }

  function login(hint: string | null) {
    if (!hint) return false;
    const words = hint
      .normalize("NFKC")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/);
    const compact = words.join("");
    return (
      words.some((word) => ["auth", "2fa", "mfa", "otp"].includes(word)) ||
      [
        "login",
        "signin",
        "logon",
        "signon",
        "authenticate",
        "authentication",
        "username",
        "password",
        "passwd",
        "passcode",
        "passkey",
        "webauthn",
        "onetimecode",
      ].some((word) => compact.includes(word))
    );
  }

  function destination(form: HTMLFormElement | null) {
    if (!form) return location.href;
    const attr = (name: string) =>
      Element.prototype.getAttribute.call(form, name);
    if (request.kind === "form" && (login(attr("name")) || login(attr("id"))))
      return;
    // Parse raw actions, including submit overrides outside the form.
    // A control named "action" can hide the corresponding form property.
    const actions = [
      [attr("action"), attr("method"), attr("target"), attr("enctype")],
    ];
    for (const button of document.querySelectorAll(
      ":is(button,input):is([formaction],[formmethod],[formtarget],[formenctype])",
    )) {
      if (
        (button instanceof HTMLButtonElement ||
          button instanceof HTMLInputElement) &&
        button.form === form
      )
        actions.push([
          button.getAttribute("formaction") ?? attr("action"),
          button.getAttribute("formmethod"),
          button.getAttribute("formtarget"),
          button.getAttribute("formenctype"),
        ]);
    }
    for (const action of actions) {
      const url = URL.parse(action[0] || location.href, document.baseURI);
      if (
        !url ||
        url.protocol !== location.protocol ||
        url.origin !== origin ||
        url.username ||
        url.password ||
        (request.kind === "form" && login(url.pathname))
      )
        return;
      action[0] = url.href;
    }
    return JSON.stringify([location.href, attr("id"), attr("name"), actions]);
  }

  function fits(element: Control, value: string) {
    if (element instanceof HTMLSelectElement)
      return emptyChoice(element) && optionIndex(element, value) >= 0;
    return !(
      (element.maxLength >= 0 && value.length > element.maxLength) ||
      (element instanceof HTMLInputElement && /[\r\n]/.test(value)) ||
      (["email", "url"].includes(element.type) && value.trim() !== value)
    );
  }

  function insert(element: Control, value: string) {
    // The native setter lets React detect the edit on the input event.
    if (element instanceof HTMLSelectElement) {
      element.selectedIndex = optionIndex(element, value);
    } else {
      const prototype =
        element instanceof HTMLInputElement
          ? HTMLInputElement.prototype
          : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
        element,
        value,
      );
    }
    element.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  if (request.kind === "field") {
    const { value } = request;
    if (value !== undefined && previous?.element !== document.activeElement)
      return;
    const field = ordinary(document.activeElement);
    if (!field || field === "login") return;
    const { element, tokens, identity } = field;
    const form = element.form;
    const action = destination(form);
    if (!action) return;
    const signature = JSON.stringify([identity, action]);
    if (value === undefined) {
      state.kitpassField = { token, element, form, destination: signature };
      if (element instanceof HTMLSelectElement) return "Address choice";
      if (element.type === "email" || tokens.includes("email")) return "Email";
      if (
        element.type === "tel" ||
        tokens.some((t) => t === "tel" || t.startsWith("tel-"))
      )
        return "Phone";
      if (tokens.includes("postal-code")) return "Postal code";
      if (
        tokens.some(
          (t) => t === "street-address" || t.startsWith("address-line"),
        )
      )
        return "Address";
      if (tokens.some((t) => t === "name" || t.endsWith("-name")))
        return "Name";
      return element instanceof HTMLTextAreaElement
        ? "Text area"
        : "Text field";
    }

    if (
      previous?.form !== form ||
      previous.destination !== signature ||
      !fits(element, value)
    )
      return;
    insert(element, value);
    return true;
  }

  const focused = document.activeElement;
  if (focused instanceof HTMLIFrameElement || login(location.pathname)) return;
  const owner =
    focused instanceof HTMLInputElement ||
    focused instanceof HTMLTextAreaElement ||
    focused instanceof HTMLButtonElement ||
    focused instanceof HTMLSelectElement
      ? focused.form
      : focused?.closest("form");
  const forms = Array.from(document.querySelectorAll("form")).filter(
    (form) =>
      !Element.prototype.closest.call(form, blocked) &&
      Element.prototype.checkVisibility.call(form, visibility),
  );
  const form = owner ?? (forms.length === 1 ? forms[0] : undefined);
  if (!form || !forms.includes(form)) return;
  const action = destination(form);
  if (!action) return;

  const fields = new Map<string, Contact>();
  const usage: Record<string, Usage> = {};
  const seen = new Set<string>();
  // Let Chrome check a detached control. This avoids a value read, a live
  // attribute change and custom element callbacks.
  const scratch = document.implementation.createHTMLDocument();
  for (const element of document.querySelectorAll<Control>(
    "input, textarea, select",
  )) {
    if (element.form !== form) continue;
    if (
      element.type === "password" ||
      login(element.getAttribute("autocomplete")) ||
      login(element.id) ||
      login(element.name)
    )
      return;
    // The browser parses valid section, shipping and contact prefixes.
    const tokens = element.autocomplete.split(" ");
    const key = tokens.at(-1);
    if (!key || !request.tokens.includes(key)) continue;
    if (element instanceof HTMLInputElement && element.multiple) continue;
    if (
      !["text", "email", "tel", "textarea", "select-one"].includes(element.type)
    )
      continue;
    if (element.type === "email" && key !== "email") continue;
    if (element.type === "tel" && !key.startsWith("tel")) continue;
    if (element.type === "textarea" && key !== "street-address") continue;
    const field = ordinary(element, key);
    if (field === "login") return;
    if (!field) continue;
    if (seen.has(key)) {
      fields.delete(key);
      continue;
    }
    seen.add(key);
    const qualifier = tokens.find((t) => t === "work" || t === "home");
    if (qualifier) usage[key] = qualifier;
    let empty;
    if (element instanceof HTMLSelectElement) empty = emptyChoice(element);
    else {
      const probe = scratch.importNode(element, false);
      probe.required = true;
      empty = probe.validity.valueMissing;
    }
    fields.set(key, {
      element,
      identity: field.identity,
      empty,
    });
  }

  const { entries } = request;
  if (!entries) {
    const available = [...fields.keys()].filter(
      (key) => fields.get(key)!.empty,
    );
    if (!available.length) return;
    state.kitpassForm = { token, form, destination: action, fields };
    return {
      fields: available,
      usage: Object.fromEntries(
        available.filter((key) => usage[key]).map((key) => [key, usage[key]]),
      ),
    };
  }
  if (
    preview?.form !== form ||
    preview.destination !== action ||
    preview.fields.size !== fields.size
  )
    return;
  for (const [key, field] of fields) {
    const old = preview.fields.get(key);
    if (
      old?.element !== field.element ||
      old.identity !== field.identity ||
      old.empty !== field.empty
    )
      return;
  }
  // An empty batch verifies the final state after the last change event.
  if (!entries.length) return true;
  for (const [key, value] of entries) {
    const field = fields.get(key);
    if (!field?.empty || !fits(field.element, value)) return;
    if (field.element instanceof HTMLSelectElement) continue;
    if (value.length < field.element.minLength) return;
    const probe = scratch.importNode(field.element, false);
    if (key === "email" && probe instanceof HTMLInputElement) {
      if (value.trim() !== value) return;
      probe.type = "email";
    }
    probe.value = value;
    if (!probe.validity.valid) return;
  }
  const [key, value] = entries[0];
  const field = fields.get(key)!;
  insert(field.element, value);
  field.empty = false;
  // Only the popup receives the next token. Never retain the chosen values.
  const next = crypto.randomUUID();
  state.kitpassForm = { token: next, form, destination: action, fields };
  return next;
}

async function current(page: Target) {
  const tab = await target();
  active();
  return tab?.id === page.id && tab.origin === page.origin;
}

async function inspect(page: Target, kind: FieldRequest["kind"]) {
  if (!navigator.userActivation.isActive || !(await current(page))) return;
  const token = crypto.randomUUID();
  try {
    const [answer] = await chrome.scripting.executeScript({
      target: { tabId: page.id, frameIds: [0] },
      func: pageFields,
      args: [
        page.origin,
        token,
        kind === "field" ? { kind } : { kind, tokens: contactFields },
      ],
    });
    active();
    if (answer?.frameId === 0 && answer.documentId)
      return {
        selection: {
          id: page.id,
          origin: page.origin,
          documentId: answer.documentId,
          token,
        },
        result: answer.result,
      };
  } catch {}
}

export async function inspectField(
  page: Target,
): Promise<FieldTarget | undefined> {
  const answer = await inspect(page, "field");
  if (typeof answer?.result === "string")
    return { ...answer.selection, label: answer.result };
}

export async function fillField(
  page: Target,
  field: FieldTarget,
  value: string,
): Promise<void> {
  check(
    navigator.userActivation.isActive,
    "Select the value again to fill this field.",
  );
  check(
    typeof value === "string" && value.length,
    "Choose a plain value to fill.",
  );
  check(
    field.id === page.id &&
      field.origin === page.origin &&
      (await current(page)),
    "The active site changed. Reopen Kitpass.",
  );
  try {
    const [answer] = await chrome.scripting.executeScript({
      target: { tabId: page.id, documentIds: [field.documentId] },
      func: pageFields,
      args: [page.origin, field.token, { kind: "field", value }],
    });
    active();
    if (answer?.result === true) return;
  } catch {}
  throw new Problem(
    "The field changed or cannot accept this value. Select the field and reopen Kitpass.",
  );
}

// Chrome keeps transient activation for several seconds after the preview.
// Require a new, trusted popup action before the first form write.
let waiting: AbortController | undefined;
let approved: string | undefined;
export async function inspectForm(
  page: Target,
): Promise<FormTarget | undefined> {
  const answer = await inspect(page, "form");
  waiting?.abort();
  waiting = undefined;
  approved = undefined;
  if (
    !answer?.result ||
    typeof answer.result !== "object" ||
    !Array.isArray(answer.result.fields)
  )
    return;
  const controller = new AbortController();
  waiting = controller;
  const { token } = answer.selection;
  function confirm(event: Event) {
    if (!event.isTrusted || !navigator.userActivation.isActive) return;
    if (event instanceof KeyboardEvent && event.repeat) return;
    approved = token;
    controller.abort();
    waiting = undefined;
  }
  for (const event of ["click", "keydown"])
    window.addEventListener(event, confirm, {
      capture: true,
      signal: controller.signal,
    });
  return { ...answer.selection, ...answer.result };
}

export async function fillForm(
  page: Target,
  form: FormTarget,
  values: Record<string, string>,
): Promise<void> {
  check(
    navigator.userActivation.isActive && !waiting,
    "Review the form and select Fill again.",
  );
  const selected = !!approved && approved === form.token;
  if (selected) approved = undefined;
  check(
    form.id === page.id && form.origin === page.origin && (await current(page)),
    "The active site changed. Reopen Kitpass.",
  );
  check(selected, "The form changed. Review the form again.");
  const entries =
    values && typeof values === "object" && !Array.isArray(values)
      ? Object.entries(values)
      : [];
  check(
    entries.length &&
      entries.every(
        ([key, value]) =>
          form.fields.includes(key) &&
          typeof value === "string" &&
          value.trim().length,
      ),
    "Choose a plain value for each selected form field.",
  );
  let token = form.token;
  let count = 0;
  try {
    // Check all choices before the first edit. Each later call checks the tab,
    // document and form again after the site's input and change handlers.
    for (; count <= entries.length; count++) {
      if (count && !(await current(page))) break;
      const batch = count ? entries.slice(count, count + 1) : entries;
      const [answer] = await chrome.scripting.executeScript({
        target: { tabId: page.id, documentIds: [form.documentId] },
        func: pageFields,
        args: [
          page.origin,
          token,
          { kind: "form", tokens: contactFields, entries: batch },
        ],
      });
      active();
      if (count === entries.length && answer?.result === true) return;
      if (typeof answer?.result !== "string") break;
      token = answer.result;
    }
  } catch {
    throw new Problem(
      "The form changed. Check which fields are filled before you try again.",
    );
  }
  throw new Problem(
    count
      ? "The form changed during fill. Check which fields are filled before you try again."
      : "The form changed or cannot accept these values. Review the form again.",
  );
}
