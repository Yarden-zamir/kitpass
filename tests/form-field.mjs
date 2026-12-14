import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const dir = mkdtempSync(join(tmpdir(), "kitpass-field-"));
const extension = join(dir, "extension");
const require = createRequire(import.meta.url);
let context;
function bundle(path, source) {
  writeFileSync(path + ".ts", source);
  execFileSync("bun", [
    "--no-env-file",
    "build",
    path + ".ts",
    "--target=browser",
    "--production",
    "--minify",
    "--define",
    'KITPASS_ORIGIN="https://kitshn.invalid"',
    "--define",
    "KITPASS_STRONG=false",
    "--define",
    "KITPASS_NATIVE_VAULT=true",
    "--define",
    "KITPASS_CARD_MODE=false",
    "--outfile",
    path + ".js",
  ]);
}

try {
  mkdirSync(extension);
  writeFileSync(
    join(extension, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Kitpass field fixture",
      version: "1",
      permissions: ["activeTab", "scripting"],
      background: { service_worker: "worker.js" },
      action: { default_popup: "popup.html" },
    }),
  );
  writeFileSync(
    join(extension, "worker.js"),
    "chrome.runtime.onInstalled.addListener(() => {});",
  );
  writeFileSync(
    join(extension, "popup.html"),
    '<button>Fill</button><script type="module" src="popup.js"></script>',
  );
  bundle(
    join(extension, "popup"),
    `
    import { target } from ${JSON.stringify(resolve("src/browser.ts"))};
    import { inspectField, fillField, inspectForm, fillForm } from ${JSON.stringify(resolve("src/form-field.ts"))};
    Object.assign(window, {target, inspectField, fillField, inspectForm, fillForm});
  `,
  );
  bundle(
    join(dir, "controlled"),
    `
    import {createElement as h, useState} from ${JSON.stringify(require.resolve("react"))};
    import {createRoot} from ${JSON.stringify(require.resolve("react-dom/client"))};
    function Editor() {
      const [text, setText] = useState("");
      const [address, setAddress] = useState("");
      if (window.control === "select")
        return h("form", null,
          h("select", {id:"field", autoComplete:"country",value:text,onChange:e=>setText(e.target.value)},
            h("option",{value:""},"Choose country"), h("option",{value:"CA"},"Canada")),
          h("output",null,text));
      if (window.control === "contact")
        return h("form", null,
          h("input", {id: "field", autoComplete: "given-name", value: text, onChange: e => setText(e.target.value)}),
          h("textarea", {id: "street", autoComplete: "street-address", value: address, onChange: e => setAddress(e.target.value)}),
          h("output", null, text + " / " + address));
      return h("form", null,
        h(window.control, {id: "field", value: text, onChange: e => setText(e.target.value)}),
        h("output", null, text));
    }
    createRoot(document.getElementById("root")).render(h(Editor));
  `,
  );

  context = await chromium.launchPersistentContext(join(dir, "profile"), {
    headless: true,
    channel: "chromium",
    args: [
      "--disable-background-networking",
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  context.setDefaultTimeout(6000);
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const driver = context.pages()[0];
  const popupUrl = "chrome-extension://" + id + "/popup.html";
  await driver.goto(popupUrl + "?driver");
  await context.route("http{,s}://**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><body></body>",
    }),
  );
  const page = await context.newPage();
  await page.goto("https://form.example.invalid/");
  const cdp = await context.browser().newBrowserCDPSession();
  let popup, sessionId;
  async function openPopup(tab) {
    const { targetInfos } = await cdp.send("Target.getTargets", {
      filter: [{ type: "tab" }, { exclude: true }],
    });
    const { targetId } = targetInfos.find((t) => t.url === tab.url());
    await cdp.send("Extensions.triggerAction", { id, targetId });
    popup = await driver.waitForFunction(() => {
      const p = chrome.extension.getViews({ type: "popup" })[0];
      return p?.inspectField && p;
    });
    const view = (await cdp.send("Target.getTargets")).targetInfos.find(
      (t) => t.url === popupUrl,
    );
    ({ sessionId } = await cdp.send("Target.attachToTarget", {
      targetId: view.targetId,
    }));
  }
  let seq = 0;
  async function input(method, params) {
    await cdp.send("Target.sendMessageToTarget", {
      sessionId,
      message: JSON.stringify({ id: ++seq, method, params }),
    });
  }
  async function gesture(event = "keydown") {
    await popup.evaluate((p, event) => {
      p.pressed = false;
      p.addEventListener(event, () => (p.pressed = true), { once: true });
    }, event);
    if (event === "click") {
      const point = await popup.evaluate((p) => {
        const box = p.document.querySelector("button").getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
      for (const type of ["mousePressed", "mouseReleased"])
        await input("Input.dispatchMouseEvent", {
          type,
          ...point,
          button: "left",
          clickCount: 1,
        });
    } else {
      await input("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
    }
    await driver.waitForFunction(() => {
      const p = chrome.extension.getViews({ type: "popup" })[0];
      return p?.pressed && p.navigator.userActivation.isActive;
    });
  }
  async function fixture(html) {
    await page.evaluate((html) => {
      document.body.innerHTML = html;
      document.querySelector("#field")?.focus();
      window.events = [];
      for (const event of ["input", "change", "submit"]) {
        document.body["on" + event] = (e) => {
          e.preventDefault();
          window.events.push([e.type, e.target.id]);
        };
      }
    }, html);
  }
  const inspect = async () => {
    await gesture();
    return popup.evaluate(async (p) => {
      p.page = await p.target();
      return (p.field = await p.inspectField(p.page));
    });
  };
  const fill = async (value) => {
    await gesture();
    return popup.evaluate(
      (p, value) => p.fillField(p.page, p.field, value),
      value,
    );
  };
  async function inspectContact() {
    await gesture();
    return popup.evaluate(async (p) => {
      p.page = await p.target();
      return (p.form = await p.inspectForm(p.page));
    });
  }
  async function fillContact(values, selection) {
    await gesture();
    return popup.evaluate(
      (p, [values, selection]) =>
        p.fillForm(p.page, selection ?? p.form, values),
      [values, selection],
    );
  }
  const events = () => page.evaluate(() => window.events);
  await fixture('<form><input id="field" autocomplete="name"></form>');
  await openPopup(page);
  assert.equal(
    await popup.evaluate(async (p) => {
      p.page = await p.target();
      return p.inspectField(p.page);
    }),
    undefined,
  );
  await assert.rejects(
    popup.evaluate((p) => p.fillField(p.page, {}, "Fixture")),
    /Select the value again/,
  );
  assert.equal(await popup.evaluate((p) => p.inspectForm(p.page)), undefined);
  await assert.rejects(
    popup.evaluate((p) => p.fillForm(p.page, {}, { name: "Sample" })),
    /Review the form/,
  );
  await popup.evaluate((p) =>
    p.chrome.scripting.executeScript({
      target: { tabId: p.page.id },
      func: () => {
        window.reads = 0;
        window.otherHints = 0;
        const get = Element.prototype.getAttribute;
        Element.prototype.getAttribute = function (name) {
          if (this.id === "other") window.otherHints++;
          if (this.id === "unmarked" && name !== "autocomplete")
            window.otherHints++;
          if (name === "value") window.reads++;
          return get.call(this, name);
        };
        for (const type of [
          HTMLInputElement,
          HTMLTextAreaElement,
          HTMLSelectElement,
        ]) {
          for (const key of ["placeholder", "labels"]) {
            if (!(key in type.prototype)) continue;
            const read = Object.getOwnPropertyDescriptor(
              type.prototype,
              key,
            ).get;
            Object.defineProperty(type.prototype, key, {
              get() {
                if (this.id === "unmarked") window.otherHints++;
                return read.call(this);
              },
            });
          }
          for (const property of [
            "value",
            "defaultValue",
            "textContent",
            "innerText",
            ...(type === HTMLSelectElement
              ? ["selectedIndex", "selectedOptions"]
              : []),
          ])
            Object.defineProperty(type.prototype, property, {
              get() {
                window.reads++;
                return "";
              },
            });
        }
      },
    }),
  );
  assert(await inspect());
  await fill("Previously focused");
  assert.equal(await page.locator("#field").inputValue(), "Previously focused");
  await fixture(
    '<form><input id="field" name="action"></form><form><button formaction="https://other.invalid"></button></form>',
  );
  assert(await inspect());
  await fill("Only this form");
  assert.equal(await page.locator("#field").inputValue(), "Only this form");

  const allowed = [
    ['<input id="field" value="fixture text">', "Text field", "Sample"],
    [
      '<label><span>Recipient</span><input id="field"><textarea>password</textarea></label>',
      "Text field",
      "Sample",
    ],
    ['<input id="field" type="email">', "Email", "sample@example.invalid"],
    ['<input id="field" type="tel">', "Phone", "+1 202 555 0100"],
    ['<input id="field" type="search">', "Text field", "Station"],
    ['<input id="field" type="url">', "Text field", "https://example.invalid/"],
    ['<input id="field" autocomplete="shipping given-name">', "Name", "Casey"],
    [
      '<input id="field" autocomplete="shipping postal-code">',
      "Postal code",
      "12345",
    ],
    [
      '<input id="field" autocomplete="billing address-line1">',
      "Address",
      "12 Sample Way",
    ],
    [
      '<textarea id="field" autocomplete="street-address"></textarea>',
      "Address",
      "12 Sample Way\nUnit B",
    ],
    ['<textarea id="field"></textarea>', "Text area", "Hello"],
    [
      '<select id="field" autocomplete="shipping country"><option value="">Country</option><option value="NZ">New Zealand</option></select>',
      "Address choice",
      "NZ",
    ],
  ];
  for (const [field, label, value] of allowed) {
    await fixture(
      '<form action="/save">' +
        field +
        '<input id="other" value="untouched"><button>Submit</button></form>',
    );
    const choice = await inspect();
    assert.equal(choice?.label, label, field);
    assert.deepEqual(Object.keys(choice).sort(), [
      "documentId",
      "id",
      "label",
      "origin",
      "token",
    ]);
    await fill(value);
    assert.equal(await page.locator("#field").inputValue(), value);
    assert.equal(await page.locator("#other").inputValue(), "untouched");
    await assert.rejects(fill("Retry"), /The field changed/);
    assert.deepEqual(await events(), [
      ["input", "field"],
      ["change", "field"],
    ]);
  }
  for (const tag of ["input", "textarea"]) {
    await fixture('<div id="root"></div>');
    await page.evaluate((tag) => (window.control = tag), tag);
    await page.addScriptTag({ path: join(dir, "controlled.js") });
    await page.locator("#field").focus();
    assert(await inspect());
    await fill("React sample");
    assert.equal(await page.locator("output").textContent(), "React sample");
  }

  const denied = [
    '<select id="field"><option value="">Choose</option></select>',
    '<select id="field" autocomplete="cc-exp-month"><option value="">Choose</option></select>',
    '<select id="field" autocomplete="country"><option value="JP">Japan</option></select>',
    '<select id="field" multiple autocomplete="country"><option value="">Choose</option></select>',
    "<input>",
    '<div id="field" contenteditable></div>',
    ...["password", "file", "number", "hidden", "checkbox", "otp"].map(
      (type) => '<input id="field" type="' + type + '">',
    ),
    ...[
      "disabled",
      "readonly",
      "inert",
      'aria-disabled="true"',
      'style="opacity:0"',
      'style="visibility:hidden"',
      'style="position:fixed;left:-500px"',
      'style="-webkit-text-security:disc"',
      'name="otp"',
      'name="otp1"',
      'name="2faCode"',
      'name="payment"',
      'name="cardNumber"',
      'aria-label="Security code"',
      'placeholder="PIN"',
    ].map((attr) => '<input id="field" ' + attr + ">"),
    ...[
      "current-password",
      "new-password",
      "section-login one-time-code",
      "webauthn",
      "CC-Number",
      "cc-exp",
      "billing cc-csc",
      "transaction-amount",
      "off CC-Name extra",
    ].map(
      (token) => '<input id="field" type="text" autocomplete="' + token + '">',
    ),
    '<label>Verification code<input id="field"></label>',
    '<label><span>One-time code</span><input id="field"></label>',
    '<span id="title">Card number</span><input id="field" aria-labelledby="title">',
    '<label for="field">Password</label><input id="field">',
    '<textarea id="field" autocomplete="cc-number"></textarea>',
    '<form action="https://other.invalid"><input id="field"></form>',
    '<form action="https://example@form.example.invalid"><input id="field"></form>',
    '<form action="javascript:void(0)"><input id="field"></form>',
    '<form action="https://"><input id="field"></form>',
    '<form action="https://form.example.invalid:8443"><input id="field"></form>',
    '<base href="https://other.invalid/"><form action="save"><input id="field"></form>',
    '<form><input id="field"><button formaction="https://other.invalid"></button></form>',
    '<form><input id="field"><button formaction="https://"></button></form>',
    '<form id="f"><input id="field"></form><input type="submit" form="f" formaction="https://other.invalid">',
  ];
  for (const html of denied) {
    await fixture(html);
    assert.equal(await inspect(), undefined, html);
  }
  await fixture('<iframe srcdoc="<input>"></iframe>');
  await page.frameLocator("iframe").locator("input").focus();
  assert.equal(await inspect(), undefined);

  const changed = [
    (field) => document.querySelector("#other").focus(),
    (field) => {
      const copy = field.cloneNode();
      field.replaceWith(copy);
      copy.focus();
    },
    (field) => (field.type = "password"),
    (field) => (field.type = "email"),
    (field) => (field.autocomplete = "one-time-code"),
    (field) => (field.name = "different"),
    (field) => (field.readOnly = true),
    (field) => (field.style.opacity = "0"),
    (field) => (field.form.action = "/other"),
    (field) => (field.form.method = "post"),
    (field) => field.setAttribute("form", "missing"),
    (field) => (field.form.action = "https://other.invalid"),
    (field) =>
      (field.form.querySelector("button").formAction = "https://other.invalid"),
    (field) => history.pushState(null, "", "/next"),
  ];
  for (const mutate of changed) {
    await fixture(
      '<form><input id="field"><input id="other"><button></button></form>',
    );
    assert(await inspect());
    await page.locator("#field").evaluate(mutate);
    await assert.rejects(fill("Fixture"), /The field changed/);
    assert.deepEqual(await events(), []);
    assert.deepEqual(
      await page
        .locator("input")
        .evaluateAll((fields) => fields.map((f) => f.value)),
      ["", ""],
    );
  }
  const contact =
    '<form id="delivery" action="/save">' +
    '<input id="field" autocomplete="section-delivery shipping GIVEN-NAME">' +
    '<input id="mail" type="email" autocomplete="work email">' +
    "<button>Submit</button></form>";
  const chosen = { "given-name": "Casey", email: "sample@example.invalid" };
  const selected = Object.keys(chosen);
  const inputs = () =>
    page
      .locator("input, textarea")
      .evaluateAll((nodes) => nodes.map((el) => el.value));
  await fixture(
    contact + '<form><input id="other" autocomplete="email"></form>',
  );
  const preview = await inspectContact();
  assert.deepEqual(Object.keys(preview).sort(), [
    "documentId",
    "fields",
    "id",
    "origin",
    "token",
    "usage",
  ]);
  assert.equal(preview.origin, new URL(page.url()).origin);
  assert.deepEqual(preview.usage, { email: "work" });
  assert.deepEqual(preview.fields, selected);
  assert.deepEqual(await events(), []);
  await assert.rejects(
    popup.evaluate((p, values) => {
      p.dispatchEvent(new p.KeyboardEvent("keydown"));
      return p.fillForm(p.page, p.form, values);
    }, chosen),
    /Review the form/,
  );
  await gesture("click");
  await popup.evaluate(
    (p, email) => p.fillForm(p.page, p.form, { email }),
    chosen.email,
  );
  assert.deepEqual(await inputs(), ["", chosen.email, ""]);
  assert.deepEqual(await events(), [
    ["input", "mail"],
    ["change", "mail"],
  ]);
  await assert.rejects(fillContact(chosen), /The form changed/);

  // Include typed text, default text and a previous entry that the user erased.
  await fixture(
    "<form>" +
      '<input autocomplete="given-name" value="Existing">' +
      '<input autocomplete="organization">' +
      '<textarea autocomplete="street-address">Initial address</textarea>' +
      '<input autocomplete="family-name" value="Clear me">' +
      '<input autocomplete="tel" value=" ">' +
      '<input name="action" autocomplete="email">' +
      "</form>",
  );
  await page.evaluate(() => {
    document.querySelector('[autocomplete="organization"]').value = "Typed";
    document.querySelector('[autocomplete="family-name"]').value = "";
    window.edits = 0;
    window.observer = new MutationObserver(
      (changes) => (window.edits += changes.length),
    );
    window.observer.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });
  assert.deepEqual((await inspectContact()).fields, ["family-name", "email"]);
  assert.equal(
    await page.evaluate(() => {
      window.observer.disconnect();
      return window.edits;
    }),
    0,
  );
  await fillContact({ "family-name": "Example", email: chosen.email });
  assert.deepEqual(await inputs(), [
    "Existing",
    "Typed",
    "Initial address",
    "Example",
    " ",
    chosen.email,
  ]);

  const supported = [
    "name",
    "honorific-prefix",
    "given-name",
    "additional-name",
    "family-name",
    "honorific-suffix",
    "organization",
    "organization-title",
    "email",
    "tel",
    "tel-country-code",
    "tel-national",
    "tel-area-code",
    "tel-local",
    "tel-local-prefix",
    "tel-local-suffix",
    "tel-extension",
    "street-address",
    "address-line1",
    "address-line2",
    "address-line3",
    "address-level1",
    "address-level2",
    "address-level3",
    "address-level4",
    "postal-code",
    "country",
    "country-name",
  ];
  await fixture(
    "<form>" +
      supported
        .map((token) =>
          token === "tel"
            ? '<input type="tel" autocomplete="mobile tel">'
            : '<input autocomplete="' + token + '">',
        )
        .join("") +
      "</form>",
  );
  assert.deepEqual((await inspectContact()).fields, supported);
  const examples = Object.fromEntries(
    supported.map((key) => [
      key,
      key === "email" ? chosen.email : "Sample " + key,
    ]),
  );
  await fillContact(examples);
  assert.deepEqual(await inputs(), Object.values(examples));
  assert.equal((await events()).length, 2 * supported.length);
  assert.equal(await inspectContact(), undefined);

  const addressForm =
    '<form><input id="field" autocomplete="given-name">' +
    '<select autocomplete="shipping country" id="country"><option value="" selected disabled>Choose country</option><option value="CA">Canada</option></select>' +
    '<select autocomplete="address-level1" id="region"><option value="">Choose</option><option value="BC">British Columbia</option></select></form>';
  await fixture(addressForm);
  assert.deepEqual((await inspectContact()).fields, [
    "given-name",
    "country",
    "address-level1",
  ]);
  const addressFields = {
    "given-name": "Robin",
    country: "ca",
    "address-level1": "British Columbia",
  };
  await fillContact(addressFields);
  assert.equal(await page.locator("#country").inputValue(), "CA");
  assert.equal(await page.locator("#region").inputValue(), "BC");
  assert.equal(await inspectContact(), undefined);
  assert.deepEqual(
    await events(),
    ["field", "country", "region"].flatMap((id) => [
      ["input", id],
      ["change", id],
    ]),
  );
  const menus = [
    '<option disabled value="CA">Canada</option>',
    '<option hidden value="CA">Canada</option>',
    '<option value="CA">Canada</option><option value="other">CA</option>',
    '<optgroup disabled><option value="CA">Canada</option></optgroup>',
    '<option value="OTHER">Other</option>',
  ];
  for (const options of menus) {
    await fixture(
      addressForm.replace('<option value="CA">Canada</option>', options),
    );
    assert(await inspectContact());
    await assert.rejects(fillContact(addressFields), /cannot accept/);
    assert.deepEqual(await events(), []);
    assert.equal(await page.locator("#field").inputValue(), "");
  }
  await fixture(addressForm);
  assert(await inspectContact());
  await page
    .locator("#country")
    .evaluate((el) => (el.options[1].label = "Changed"));
  await assert.rejects(fillContact(addressFields), /form changed/);
  assert.deepEqual(await events(), []);
  await fixture(addressForm);
  assert(await inspectContact());
  await page.locator("#country").evaluate((el) => (el.selectedIndex = 1));
  await assert.rejects(fillContact(addressFields), /form changed/);
  assert.deepEqual(await events(), []);
  assert.deepEqual((await inspectContact()).fields, [
    "given-name",
    "address-level1",
  ]);
  await fixture('<div id="root"></div>');
  await page.evaluate(() => (window.control = "select"));
  await page.addScriptTag({ path: join(dir, "controlled.js") });
  await page.locator("#field").focus();
  assert(await inspect());
  await fill("Canada");
  assert.equal(await page.locator("output").textContent(), "CA");

  await fixture('<div id="root"></div>');
  await page.evaluate(() => (window.control = "contact"));
  await page.addScriptTag({ path: join(dir, "controlled.js") });
  await page.locator("#field").focus();
  assert.deepEqual((await inspectContact()).fields, [
    "given-name",
    "street-address",
  ]);
  await fillContact({
    "given-name": "Casey",
    "street-address": "12 Sample Way\nUnit B",
  });
  assert.equal(
    await page.locator("output").textContent(),
    "Casey / 12 Sample Way\nUnit B",
  );

  const ignored = [
    '<input id="unmarked" type="email" placeholder="Email">',
    '<input autocomplete="unknown email">',
    '<input autocomplete="shipping email tel">',
    '<input autocomplete="off">',
    '<input autocomplete="cc-name">',
    '<input autocomplete="transaction-amount">',
    '<input autocomplete="bday">',
    '<input type="email" autocomplete="name">',
    '<input type="tel" autocomplete="email">',
    '<input type="search" autocomplete="name">',
    '<input type="email" multiple autocomplete="email">',
    '<label>Verification code<input autocomplete="tel"></label>',
    '<input placeholder="PIN" autocomplete="given-name">',
    '<input name="cardNumber" autocomplete="organization">',
    '<input name="code" autocomplete="tel">',
    '<input aria-label="API key" autocomplete="organization">',
    '<input autocomplete="home email"><input autocomplete="work email" value="Existing">',
    '<input autocomplete="shipping address-line1"><input autocomplete="billing address-line1"><input autocomplete="address-line1">',
    ...[
      "hidden",
      "readonly",
      "disabled",
      "inert",
      'aria-hidden="TRUE"',
      'style="opacity:0"',
      'style="-webkit-text-security:disc"',
      'style="position:fixed;left:-999px"',
    ].map((attr) => '<input autocomplete="name" ' + attr + ">"),
  ];
  for (const html of ignored) {
    await fixture(
      "<form>" + html + '<input autocomplete="address-level2"></form>',
    );
    assert.deepEqual((await inspectContact()).fields, ["address-level2"], html);
  }
  await fixture(contact + '<form hidden><input autocomplete="name"></form>');
  await page.locator("#field").blur();
  assert.deepEqual((await inspectContact()).fields, selected);
  await fillContact(chosen);
  assert.deepEqual(await inputs(), [...Object.values(chosen), ""]);

  const deniedForms = [
    '<input id="field" autocomplete="email">',
    '<form hidden><input autocomplete="email"></form>',
    '<form><input autocomplete="email"></form><form><input autocomplete="given-name"></form>',
    contact.replace("/save", "https://other.invalid"),
    contact.replace("/save", "https://"),
    contact.replace("/save", "/sign-in"),
    contact.replace("/save", "/auth"),
    contact.replace("delivery", "login-form"),
    contact.replace('id="mail"', 'id="mail" placeholder="Username"'),
    contact.replace('id="mail"', 'id="mail" aria-label="Sign in"'),
    contact + '<input type="password" form="delivery">',
    contact +
      '<button form="delivery" formaction="https://other.invalid"></button>',
    ...[
      'type="password" hidden',
      'autocomplete="username"',
      'autocomplete="one-time-code"',
      'autocomplete="email webauthn"',
      'name="password"',
      'autocomplete="off current-password extra"',
    ].map((attr) => contact + '<input form="delivery" ' + attr + ">"),
  ];
  for (const html of deniedForms) {
    await fixture(html);
    assert.equal(await inspectContact(), undefined, html);
    assert.deepEqual(await events(), []);
  }
  await fixture(contact + '<iframe srcdoc="<input>"></iframe>');
  await page.frameLocator("iframe").locator("input").focus();
  assert.equal(await inspectContact(), undefined);

  await fixture(contact);
  const oldChoice = await inspectContact();
  const newChoice = await inspectContact();
  assert.notEqual(oldChoice.token, newChoice.token);
  await assert.rejects(fillContact(chosen, oldChoice), /The form changed/);
  await fillContact(chosen);
  assert.deepEqual(await inputs(), Object.values(chosen));
  assert.deepEqual(await events(), [
    ["input", "field"],
    ["change", "field"],
    ["input", "mail"],
    ["change", "mail"],
  ]);
  await page.evaluate(() => document.querySelector("form").reset());
  await assert.rejects(fillContact(chosen), /The form changed/);
  assert.deepEqual(await inputs(), ["", ""]);

  const forged = await inspectContact();
  forged.fields.push("tel");
  await assert.rejects(
    fillContact({ ...chosen, tel: "123" }, forged),
    /The form changed/,
  );
  assert.deepEqual(await inputs(), ["", ""]);
  await fixture(contact);
  assert(await inspectContact());
  await gesture();
  const simultaneous = await popup.evaluate(async (p, values) => {
    const fill = () => p.fillForm(p.page, p.form, values);
    const attempts = await Promise.allSettled([fill(), fill()]);
    return attempts.map((attempt) => attempt.status).sort();
  }, chosen);
  assert.deepEqual(simultaneous, ["fulfilled", "rejected"]);
  assert.deepEqual(await inputs(), Object.values(chosen));
  assert.equal((await events()).length, 4);

  for (const values of [
    null,
    [],
    {},
    { ...chosen, tel: "123" },
    { ...chosen, email: 5 },
    { ...chosen, email: " " },
  ]) {
    await fixture(contact);
    assert(await inspectContact());
    await assert.rejects(fillContact(values), /Choose a plain value/);
    await assert.rejects(fillContact(chosen), /The form changed/);
    assert.deepEqual(await events(), []);
    assert.deepEqual(await inputs(), ["", ""]);
  }
  for (const [extra, email] of [
    ["", "invalid"],
    ["", " " + chosen.email],
    ["", "a\nb@example.invalid"],
    ['maxlength="5"', chosen.email],
    ['minlength="40"', chosen.email],
    ['pattern=".+@other[.]invalid"', chosen.email],
  ]) {
    await fixture(contact.replace('id="mail"', 'id="mail" ' + extra));
    assert(await inspectContact());
    await assert.rejects(fillContact({ ...chosen, email }), /cannot accept/);
    await assert.rejects(
      fillContact({ "given-name": "Casey" }),
      /The form changed/,
    );
    assert.deepEqual(await events(), []);
    assert.deepEqual(await inputs(), ["", ""]);
  }

  const formChanges = [
    (el) => el.replaceWith(el.cloneNode()),
    (el) => {
      const old = el.form;
      const copy = old.cloneNode();
      copy.append(...old.childNodes);
      old.replaceWith(copy);
    },
    (el) => el.setAttribute("form", "missing"),
    (el) => (el.type = "password"),
    (el) => (el.autocomplete = "one-time-code"),
    (el) => (el.autocomplete = "home email"),
    (el) => (el.placeholder = "Card number"),
    (el) => el.setAttribute("aria-label", "New email"),
    (el) => (el.name = "changed"),
    (el) => (el.maxLength = 50),
    (el) => (el.readOnly = true),
    (el) => (el.style.opacity = "0"),
    (el) => (el.value = "Typed"),
    (el) => el.after(el.cloneNode()),
    (el) => el.insertAdjacentHTML("afterend", '<input type="password" hidden>'),
    (el) => (el.form.id = "different"),
    (el) => (el.form.method = "post"),
    (el) => (el.form.action = "/other"),
    (el) => (el.form.action = "https://other.invalid"),
    (el) => (el.form.querySelector("button").formMethod = "post"),
    (el) =>
      document.body.insertAdjacentHTML(
        "beforeend",
        '<button form="delivery" formaction="https://other.invalid"></button>',
      ),
    (el) => {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<form><input id="switch" autocomplete="name"></form>',
      );
      document.getElementById("switch").focus();
    },
    () => history.pushState(null, "", "/different"),
  ];
  for (const change of formChanges) {
    await fixture(contact);
    assert.deepEqual((await inspectContact()).fields, selected);
    await page.locator("#mail").evaluate(change);
    const before = await inputs();
    await assert.rejects(
      fillContact(chosen),
      /The form changed/,
      String(change),
    );
    assert.deepEqual(await inputs(), before);
    assert.deepEqual(await events(), []);
  }

  // A site can change the next control or the destination after the first edit.
  const interruptions = [
    "replace",
    "password",
    "hidden",
    "filled",
    "destination",
    "clear",
  ];
  for (const reason of interruptions) {
    await fixture(contact);
    await page.evaluate((reason) => {
      const first = document.getElementById("field");
      const mail = document.getElementById("mail");
      first.oninput = () =>
        queueMicrotask(() => {
          if (reason === "replace") mail.replaceWith(mail.cloneNode());
          if (reason === "password") mail.type = "password";
          if (reason === "hidden") mail.hidden = true;
          if (reason === "filled") mail.value = "Site entry";
          if (reason === "destination") mail.form.action = "/changed";
          if (reason === "clear") first.value = "";
        });
    }, reason);
    assert(await inspectContact());
    await assert.rejects(fillContact(chosen), /during fill/, reason);
    await assert.rejects(fillContact(chosen), /The form changed/);
    assert.deepEqual(await events(), [
      ["input", "field"],
      ["change", "field"],
    ]);
    assert.deepEqual(await inputs(), [
      reason === "clear" ? "" : chosen["given-name"],
      reason === "filled" ? "Site entry" : "",
    ]);
  }
  await fixture(contact);
  await page.locator("#mail").evaluate((el) => {
    el.onchange = () => (el.value = "");
  });
  assert(await inspectContact());
  await assert.rejects(fillContact(chosen), /during fill/);
  assert.deepEqual(await inputs(), [chosen["given-name"], ""]);

  assert.deepEqual(
    await popup.evaluate(
      async (p) =>
        (
          await p.chrome.scripting.executeScript({
            target: { tabId: p.page.id },
            func: () => [window.reads, window.otherHints],
          })
        )[0].result,
    ),
    [0, 0],
  );
  await fixture('<input id="field">');
  const first = await inspect();
  const latest = await inspect();
  assert.notEqual(first.token, latest.token);
  await assert.rejects(
    popup.evaluate((p, first) => p.fillField(p.page, first, "Stale"), first),
    /The field changed/,
  );
  await fill("Latest");
  assert.equal(await page.locator("#field").inputValue(), "Latest");
  await fixture('<input id="field" maxlength="5">');
  assert(await inspect());
  await assert.rejects(fill({ value: "Fixture" }), /Choose a plain value/);
  await assert.rejects(fill("Fixture"), /cannot accept/);
  assert.equal(await page.locator("#field").inputValue(), "");
  for (const [html, value] of [
    ['<input id="field">', "Line one\nLine two"],
    ['<input type="email" id="field">', " user@example.invalid"],
  ]) {
    await fixture(html);
    assert(await inspect());
    await assert.rejects(fill(value), /cannot accept/);
    assert.equal(await page.locator("#field").inputValue(), "");
  }
  await fixture(contact);
  assert(await inspect());
  assert(await inspectContact());
  await page.reload();
  await fixture(contact);
  await assert.rejects(fill("Fixture"), /The field changed/);
  await assert.rejects(fillContact(chosen), /The form changed/);
  assert.deepEqual(await inputs(), ["", ""]);
  assert.equal(await page.locator("#field").inputValue(), "");
  const previous = await inspect();
  const previousForm = await inspectContact();
  await popup.evaluate((p) => p.close());
  const other = await context.newPage();
  await other.goto("https://form.example.invalid/second");
  await openPopup(other);
  await gesture();
  assert.equal(
    await popup.evaluate((p, old) => p.inspectField(old), previous),
    undefined,
  );
  await assert.rejects(
    popup.evaluate((p, old) => p.fillField(old, old, "Fixture"), previous),
    /active site changed/,
  );
  assert.equal(
    await popup.evaluate((p, old) => p.inspectForm(old), previousForm),
    undefined,
  );
  await assert.rejects(
    popup.evaluate(
      (p, old) => p.fillForm(old, old, { email: "sample@example.invalid" }),
      previousForm,
    ),
    /active site changed/,
  );
  await popup.evaluate((p) => p.close());
  await other.close();
  await page.goto("http://form.example.invalid/");
  await openPopup(page);
  assert.equal(await popup.evaluate((p) => p.target()), undefined);
  await popup.evaluate((p) => p.close());
  await page.goto("http://127.0.0.1:8080/");
  await fixture('<input id="field">');
  await openPopup(page);
  assert(await inspect());
  await fill("Loopback");
  assert.equal(await page.locator("#field").inputValue(), "Loopback");
  console.log(
    `Kitpass activeTab passed on Chromium ${context.browser().version()} with ${allowed.length} ordinary fields, ${denied.length} refusals, ${changed.length} destination changes, React and navigation checks.`,
    `Contact forms passed for ${supported.length} tokens, address menus, ${ignored.length} cases with skipped fields, ${deniedForms.length} refusals, ${formChanges.length} changes and ${interruptions.length} interruptions.`,
  );
} finally {
  await context?.close();
  rmSync(dir, { recursive: true, force: true });
}
