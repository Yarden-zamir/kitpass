import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  statSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
assert(
  process.env.KITSHN_SOURCE,
  "Set KITSHN_SOURCE to a trusted Kitshn checkout.",
);
delete process.env.KITPASS_ACCESS_TOKEN;
delete process.env.KITPASS_VAULT;
delete process.env.KITPASS_CARD;
delete process.env.KITPASS_PASSKEY;
delete process.env.KITPASS_SHARES;
const dir = mkdtempSync(join(tmpdir(), "kitpass-"));
const data = join(dir, "data"),
  extension = join(dir, "extension");
const pass = "only a test phrase",
  secret = "synthetic-test-value",
  csv = join(dir, "sample.csv"),
  key = join(dir, "key"),
  snapshot = join(dir, "sample.kitpass");
let server, ctx, url;
const testCli = join(dir, "device-cli");
const built = spawnSync("bun", [
  "build",
  "--compile",
  "--no-compile-autoload-dotenv",
  "--no-compile-autoload-bunfig",
  "tests/device-cli.ts",
  "--outfile",
  testCli,
]);
assert.equal(built.status, 0);
let device = false;
const fixture = createServer((_req, res) =>
  res
    .writeHead(200, { "content-type": "text/html" })
    .end(
      '<form method="post"><input type="email" autocomplete="username"><input type="password"></form>',
    ),
);
async function start(folder, identity = "use") {
  server = spawn(process.execPath, ["scripts/local.mjs"], {
    env: {
      ...process.env,
      PORT: "0",
      KITPASS_DATA: folder,
      KITSHN_TRY_AS: identity,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  url = (await once(server.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .at(-1);
  assert(url.startsWith("http://127.0.0.1:"));
}
async function stop() {
  server.kill();
  await once(server, "exit");
}
function cli(args, input = [], fail = false) {
  const proc = spawnSync(device ? testCli : "./dist/kitpass", args, {
    env: { ...process.env, KITPASS_URL: url, KITPASS_TEST_KEYS: dir },
    input: input.join("\n") + "\n",
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(proc.status, fail ? 1 : 0, proc.stderr);
  assert(!proc.stderr.includes(pass) && !proc.stderr.includes(secret));
  return proc.stdout.trim();
}
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click();
const wait = (p, text) => p.getByText(text, { exact: false }).first().waitFor();
async function shot(p, name) {
  if (process.env.KITPASS_SHOTS)
    await p.screenshot({
      path: join(process.env.KITPASS_SHOTS, name + ".png"),
    });
}
async function appearance(p, theme, mode, scheme) {
  await p.waitForFunction(
    ([theme, mode, scheme]) => {
      const root = document.documentElement;
      return (
        root.dataset.theme === theme &&
        root.dataset.mode === mode &&
        getComputedStyle(root).colorScheme === scheme
      );
    },
    [theme, mode, scheme],
  );
}
async function enter(p, pw) {
  await p.locator("input[type=password]").first().fill(pw);
  await click(p, "Unlock");
}
try {
  for (const identity of ["anonymous", "view", "paused"]) {
    await start(join(dir, identity), identity);
    cli(["list"], [], true);
    const reply = await fetch(url + "/_kitshn/kv/me/kitpass", {
      method: "PUT",
      headers: {
        origin: url,
        "content-type": "application/json",
        "x-kitshn-requested": "1",
        "if-match": '"v0"',
      },
      body: "{}",
    });
    assert(!reply.ok);
    await stop();
  }
  await start(data);
  for (const source of [url, "https://foreign.invalid"]) {
    const result = await fetch(url + "/_kitshn/kv/me/kitpass", {
      method: "PUT",
      headers: {
        origin: source,
        "content-type": "application/json",
        ...(source !== url ? { "x-kitshn-requested": "1" } : {}),
      },
      body: "{}",
    });
    assert(!result.ok);
  }
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const origin = "http://127.0.0.1:" + fixture.address().port;
  writeFileSync(
    csv,
    "name,url,username,password,note\nFixture," +
      origin +
      "/signin,person@example.invalid," +
      secret +
      ",note\nAnother,https://example.invalid,sample,generated-test,\n",
  );
  cli(["init-password", key], [pass, pass]);
  cli(["list"], ["wrong"], true);
  cli(["import", csv], [pass, "cancel"], true);
  assert.equal(cli(["list"], [pass]), "");
  cli(["import", csv], [pass, "add"]);
  const id = cli(["search"], [pass, "Fixture"]).split(" ")[0];
  assert.equal(cli(["get", id], [pass]), secret);
  cli(["favorite", id], [pass]);
  cli(["edit", id], [pass, "", "Updated", "", "", ""]);
  cli(["backup", snapshot]);
  const disk = readFileSync(snapshot, "utf8");
  for (const value of [pass, secret, origin, "person@example.invalid"])
    assert(!disk.includes(value));
  const stale = await fetch(url + "/_kitshn/kv/me/kitpass", {
    method: "PUT",
    headers: {
      origin: url,
      "if-match": '"v0"',
      "x-kitshn-requested": "1",
      "content-type": "application/json",
    },
    body: disk,
  });
  assert.equal(stale.status, 409);
  await stop();
  await start(data);
  assert.equal(cli(["get", id], [pass]), secret);
  console.log("CLI, ciphertext, persistence and version conflicts passed");
  function testNative() {
    if (!process.env.KITPASS_NATIVE) return;
    const native = spawnSync(
      "cargo",
      [
        "test",
        "--manifest-path",
        "desktop/Cargo.toml",
        "--features",
        "visual-tests",
        "--test",
        "visual",
      ],
      {
        env: {
          ...process.env,
          KITPASS_URL: url,
          KITPASS_TEST_CSV: csv,
          KITPASS_TEST_CLI: testCli,
          KITPASS_TEST_KEYS: dir,
          KITPASS_TEST_DEVICE: device ? "1" : undefined,
          KITPASS_CONFIG_DIR: join(dir, "config"),
        },
        stdio: "inherit",
        timeout: 180000,
      },
    );
    assert.equal(native.status, 0);
    console.log("Native GPUI window and CLI passed");
  }
  testNative();
  const build = spawnSync("bun", ["--no-env-file", "scripts/build.ts"], {
    env: { ...process.env, KITPASS_OUTPUT: dir, KITPASS_URL: url },
  });
  assert.equal(build.status, 0);
  ctx = await chromium.launchPersistentContext(join(dir, "profile"), {
    headless: true,
    channel: "chromium",
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--disable-background-networking",
    ],
    viewport: { width: 1100, height: 745 },
  });
  ctx.setDefaultTimeout(6000);
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const ext = new URL(worker.url()).host;
  const web = ctx.pages()[0];
  web.on("pageerror", (e) => console.log("web error", e.name));
  await web.goto(url);
  await wait(web, "Welcome back");
  await web.emulateMedia({ colorScheme: "light" });
  await appearance(web, "ink", "system", "light");
  await shot(web, "unlock");
  await web.emulateMedia({ colorScheme: "dark" });
  await appearance(web, "ink", "system", "dark");
  await click(web, "Appearance");
  await web.keyboard.press("Tab");
  await web.getByRole("tooltip").waitFor();
  await web.keyboard.press("Escape");
  await web.getByRole("tooltip").waitFor({ state: "hidden" });
  await click(web, "Pine");
  await click(web, "Light");
  await appearance(web, "pine", "light", "light");
  await web.reload();
  await wait(web, "Welcome back");
  await appearance(web, "pine", "light", "light");
  await web.setViewportSize({ width: 320, height: 640 });
  await click(web, "Appearance");
  const panel = web.getByRole("region", { name: "Appearance" });
  const bounds = await panel.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 320);
  await shot(web, "narrow-pine");
  await click(web, "Ink");
  await click(web, "System");
  await web.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await appearance(web, "ink", "system", "dark");
  await shot(web, "narrow-ink");
  await web.setViewportSize({ width: 1100, height: 745 });
  await web.emulateMedia({ colorScheme: "light" });
  await enter(web, "wrong");
  await web.getByRole("alert").waitFor();
  await enter(web, pass);
  await wait(web, "Updated");
  await shot(web, "vault");
  await click(web, "New login");
  await web.getByLabel("Title").fill("New item");
  await click(web, "Appearance");
  await click(web, "Dark");
  await appearance(web, "ink", "dark", "dark");
  assert.equal(
    await web
      .locator(".appearance > button")
      .evaluate((button) => getComputedStyle(button).backgroundColor),
    "rgb(38, 33, 71)",
  );
  await shot(web, "web-dark");
  await click(web, "Pine");
  await appearance(web, "pine", "dark", "dark");
  await click(web, "Close appearance");
  assert.equal(await web.getByLabel("Title").inputValue(), "New item");
  assert.equal(await web.locator("[title]").count(), 0);
  await shot(web, "pine-editor");
  await web.getByLabel("Website").fill("https://new.invalid/path");
  await click(web, "Generate");
  await click(web, "Save login");
  await wait(web, "New item");
  await click(web, "Edit");
  await click(web, "Delete");
  await click(web, "Confirm delete");
  await wait(web, "Updated");
  await click(web, "Import");
  await web.locator("input[type=file]").setInputFiles(csv);
  await wait(web, "0 new · 1 changed");
  await shot(web, "import");
  await web.locator("input[type=checkbox]").check();
  await click(web, "Confirm import");
  await wait(web, "Fixture");
  await click(web, "Lock vault");
  await appearance(web, "pine", "dark", "dark");
  await wait(web, "Welcome back");
  await web.clock.install();
  await enter(web, pass);
  await wait(web, "Fixture");
  await web.clock.fastForward(301000);
  await wait(web, "Welcome back");
  console.log("Web unlock, CRUD, import and lock passed");
  const full = await ctx.newPage();
  await full.goto("chrome-extension://" + ext + "/index.html?full");
  await wait(full, "Welcome back");
  await appearance(full, "ink", "system", "light");
  await click(full, "Appearance");
  await click(full, "Pine");
  await click(full, "Dark");
  await click(full, "Close appearance");
  await enter(full, pass);
  await wait(full, "Fixture");
  await click(full, "Generator");
  await wait(full, "Password generator");
  await click(full, "Import");
  await full.locator("input[type=file]").setInputFiles(csv);
  await wait(full, "0 new · 0 changed");
  assert(
    await full.getByRole("button", { name: "Confirm import" }).isDisabled(),
  );
  const mixed = join(dir, "mixed.csv");
  writeFileSync(
    mixed,
    [
      "name,url,username,password,note",
      "Another,https://example.invalid/home,sample,replaced,",
      '"CSV, sample",https://new.invalid/login,user,"one""two","first\nsecond"',
      "Repeat,https://new.invalid,user,ignored,",
      "Invalid,file:///bad,x,ignored,",
    ].join("\n"),
  );
  async function selectMixed() {
    await full.locator("input[type=file]").setInputFiles(mixed);
    await wait(full, "1 repeated · 1 invalid");
    assert(!(await full.locator("body").innerText()).includes('one"two'));
  }
  await selectMixed();
  await wait(full, "1 new · 1 changed");
  await shot(full, "chrome-import");
  const otherId = cli(["search"], [pass, "Another"]).split(" ")[0];
  await click(full, "Confirm import");
  await wait(full, "CSV, sample");
  assert(cli(["get", otherId], [pass]) === "generated-test");
  const csvId = cli(["search"], [pass, "CSV, sample"]).split(" ")[0];
  assert(cli(["get", csvId], [pass]) === 'one"two');
  await click(full, "Import");
  await selectMixed();
  await wait(full, "0 new · 1 changed");
  assert(
    await full.getByRole("button", { name: "Confirm import" }).isDisabled(),
  );
  await full.locator("input[type=checkbox]").check();
  await click(full, "Confirm import");
  await wait(full, "CSV, sample");
  assert(cli(["get", otherId], [pass]) === "replaced");
  const page = await ctx.newPage();
  await page.goto(origin);
  async function popup() {
    await page.bringToFront();

    await worker.evaluate(() => chrome.action.openPopup());
    await full.waitForFunction(() =>
      chrome.extension
        .getViews({ type: "popup" })[0]
        ?.document.querySelector(".shell"),
    );
  }
  async function button(name) {
    await full.waitForFunction(
      (name) =>
        [
          ...chrome.extension
            .getViews({ type: "popup" })[0]
            .document.querySelectorAll("button"),
        ].some(
          (b) =>
            (b.getAttribute("aria-label") === name || b.textContent === name) &&
            !b.matches(":disabled"),
        ),
      name,
    );
    await full.evaluate(
      (name) =>
        [
          ...chrome.extension
            .getViews({ type: "popup" })[0]
            .document.querySelectorAll("button"),
        ]
          .find(
            (b) =>
              b.getAttribute("aria-label") === name || b.textContent === name,
          )
          .click(),
      name,
    );
  }
  async function popupShot(name) {
    if (!process.env.KITPASS_SHOTS) return;
    const cdp = await ctx.newCDPSession(page);
    const { targetInfos } = await cdp.send("Target.getTargets");
    const target = targetInfos.find(
      (t) => t.url === "chrome-extension://" + ext + "/index.html",
    );
    if (target) {
      const { sessionId } = await cdp.send("Target.attachToTarget", {
        targetId: target.targetId,
      });
      const result = new Promise((resolve) =>
        cdp.on("Target.receivedMessageFromTarget", (e) => {
          const data = JSON.parse(e.message);
          if (data.id === 1) resolve(data.result?.data);
        }),
      );
      await cdp.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({ id: 1, method: "Page.captureScreenshot" }),
      });
      const image = await Promise.race([
        result,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
      if (image)
        writeFileSync(
          join(process.env.KITPASS_SHOTS, name + ".png"),
          Buffer.from(image, "base64"),
        );
      await cdp.detach();
    }
  }
  await popup();
  await full.waitForFunction(() => {
    const root = chrome.extension.getViews({ type: "popup" })[0].document
      .documentElement;
    return root.dataset.theme === "pine" && root.dataset.mode === "dark";
  });
  await button("Appearance");
  await button("Pine");
  await popupShot("popup-panel");
  await button("Ink");
  await button("System");
  await button("Close appearance");
  await appearance(full, "ink", "system", "light");
  await popupShot("popup");
  await button("Fill");
  await page.waitForFunction(
    () => document.querySelector("input[type=password]").value.length > 0,
  );
  assert.equal(await page.locator("input[type=password]").inputValue(), secret);
  assert.equal(
    await page.locator("input[type=email]").inputValue(),
    "person@example.invalid",
  );
  await page
    .locator("input[type=password]")
    .evaluate((e) => (e.value = "changed-test"));
  await button("Save from page");
  await button("Update login");
  await full.waitForFunction(() =>
    chrome.extension
      .getViews({ type: "popup" })[0]
      .document.body.textContent.includes("Vault updated"),
  );
  assert.equal(cli(["get", id], [pass]), "changed-test");
  await page
    .locator("input[type=email]")
    .evaluate((e) => (e.value = "second@example.invalid"));
  await page
    .locator("input[type=password]")
    .evaluate((e) => (e.value = "another-test"));
  await button("Save from page");
  await button("Save login");
  await full.waitForFunction(() =>
    chrome.extension
      .getViews({ type: "popup" })[0]
      .document.body.textContent.includes("second@example.invalid"),
  );
  assert(cli(["list"], [pass]).includes("second@example.invalid"));
  for (const scenario of [
    "foreign",
    "get",
    "orphan",
    "new-password",
    "two-passwords",
    "override",
    "mutation",
    "hidden",
    "ambiguous",
  ]) {
    await page.evaluate((scenario) => {
      document.body.innerHTML =
        '<form method="post"><input type="email"><input type="password"></form>';
      const f = document.forms[0],
        p = f.lastChild;
      if (scenario === "foreign") f.action = "https://foreign.invalid/";
      if (scenario === "get") f.method = "get";
      if (scenario === "orphan") document.body.append(p);
      if (scenario === "new-password")
        p.autocomplete = "section-login new-password";
      if (scenario === "two-passwords") f.append(p.cloneNode());
      if (scenario === "override")
        f.insertAdjacentHTML(
          "beforeend",
          '<button formaction="https://foreign.invalid">submit</button>',
        );
      if (scenario === "mutation")
        f.firstChild.oninput = () => (p.autocomplete = "new-password");
      if (scenario === "hidden") p.style.opacity = "0";
      if (scenario === "ambiguous") f.append(f.firstChild.cloneNode());
    }, scenario);
    await full.evaluate(() =>
      chrome.extension
        .getViews({ type: "popup" })[0]
        .document.querySelector(".error")
        ?.setAttribute("data-old", "true"),
    );
    await button("Fill");
    await full.waitForFunction(() =>
      chrome.extension
        .getViews({ type: "popup" })[0]
        .document.querySelector(".error:not([data-old])"),
    );
    assert(
      await page
        .locator("input[type=password]")
        .evaluateAll((fields) => fields.every((i) => i.value === "")),
      scenario,
    );
  }
  await full.evaluate(() =>
    chrome.extension.getViews({ type: "popup" })[0].close(),
  );
  await page.goto(origin.replace("127.0.0.1", "localhost"));
  await popup();
  assert.equal(
    await full.evaluate(
      () =>
        [
          ...chrome.extension
            .getViews({ type: "popup" })[0]
            .document.querySelectorAll("button"),
        ].filter((b) => b.textContent === "Fill").length,
    ),
    0,
  );
  // Queue lock before a real key event from the other extension view.
  await full.evaluate(async () => {
    await new Promise((ready) => {
      void navigator.locks.request("kitpass-session", async () => {
        ready();
        await new Promise((resolve) => {
          window.releaseSession = resolve;
        });
      });
    });
  });
  await button("Lock");
  await full.keyboard.press("ArrowDown");
  await full.evaluate(() => window.releaseSession());
  await wait(full, "Welcome back");
  assert.equal(
    await worker.evaluate(
      async () => !!(await chrome.storage.session.get("session")).session,
    ),
    false,
  );
  await ctx.close();
  ctx = null;
  console.log(
    "Chrome MV3 sync, unlock, import, fill, capture, update, mismatched site, unsafe form and lock passed",
  );
  device = true;
  cli(["recover", join(dir, "new-key")], [readFileSync(key, "utf8").trim()]);
  assert.equal(cli(["get", id]), "changed-test");
  cli(["link"], ["wrong"], true);
  cli(["rekey", join(dir, "rotated")]);
  cli(["link"], [readFileSync(join(dir, "new-key"), "utf8").trim()], true);
  assert.equal(cli(["get", id]), "changed-test");
  const deviceBackup = join(dir, "device-backup");
  cli(["backup", deviceBackup]);
  await stop();
  await start(join(dir, "device-restore"));
  const restoredKey = join(dir, "restored-key");
  const restore = ["restore", deviceBackup, restoredKey];
  cli(restore, ["invalid"], true);
  assert(!existsSync(restoredKey));
  const altered = join(dir, "altered");
  const originalBox = JSON.parse(readFileSync(deviceBackup, "utf8"));
  const correctKey = readFileSync(join(dir, "rotated"), "utf8").trim();
  for (const field of ["logins", "recovery", "id"]) {
    const value = originalBox[field];
    writeFileSync(
      altered,
      JSON.stringify({
        ...originalBox,
        [field]: (value[0] === "a" ? "b" : "a") + value.slice(1),
      }),
    );
    cli(["restore", altered, restoredKey], [correctKey], true);
    assert(!existsSync(restoredKey));
  }
  cli(restore, [readFileSync(join(dir, "rotated"), "utf8").trim()]);
  assert.equal(cli(["get", id]), "changed-test");
  const afterRestore = join(dir, "after-restore");
  cli(["backup", afterRestore]);
  assert(JSON.parse(readFileSync(afterRestore, "utf8")).id !== originalBox.id);
  assert.equal(statSync(restoredKey).mode & 0o777, 0o600);
  cli(["link"], [correctKey], true);
  cli(["link"], [readFileSync(restoredKey, "utf8").trim()]);
  cli(["restore", snapshot, join(dir, "denied")], ["", pass], true);
  assert(!existsSync(join(dir, "denied")));
  assert(cli(["get", id]) === "changed-test");
  await stop();
  await start(join(dir, "restore"));
  cli(["restore", snapshot, join(dir, "converted-key")], ["", pass]);
  assert(cli(["get", id]) === secret);
  console.log("Recovery and encrypted restore passed");
  await stop();
  await start(join(dir, "native-device"));
  testNative();
  await stop();
  await start(join(dir, "new"));
  ctx = await chromium.launchPersistentContext(join(dir, "new-profile"), {
    headless: true,
    channel: "chromium",
    viewport: { width: 1024, height: 720 },
  });
  ctx.setDefaultTimeout(6000);
  const fresh = ctx.pages()[0];
  await fresh.goto(url);
  await wait(fresh, "Create your vault");
  await shot(fresh, "create");
  assert.equal(await fresh.locator("input[type=password]").count(), 0);
  await click(fresh, "Use a master password instead");
  for (const field of await fresh.locator("input[type=password]").all())
    await field.fill(pass);
  await click(fresh, "Create with a password");
  await wait(fresh, "Keep your recovery key");
  const code = await fresh.locator("code").innerText();
  await click(fresh, "I saved the key");
  await wait(fresh, "Your vault is ready");
  await shot(fresh, "empty");
  await click(fresh, "Lock vault");
  await click(fresh, "Use recovery key");
  await wait(fresh, "Recover access");
  const fields = await fresh.locator("input[type=password]").all();
  for (const [i, value] of [code, pass + "3", pass + "3"].entries())
    await fields[i].fill(value);
  await click(fresh, "Recover access");
  await wait(fresh, "Keep your recovery key");
  assert((await fresh.locator("code").innerText()) !== code);
  cli(["list"], [pass]);
  cli(["list"], [pass + "3"], true);
  console.log("Web password creation, idle lock and recovery passed");
  await click(fresh, "I saved the key");
  await wait(fresh, "Your vault is ready");
  cli(["list"], [pass], true);
  cli(["list"], [pass + "3"]);
  await click(fresh, "Security");
  await click(fresh, "Use a device key");
  await click(fresh, "Replace keys");
  await wait(fresh, "Keep your recovery key");
  const recovery = await fresh.locator("code").innerText();
  await click(fresh, "I saved the key");
  await click(fresh, "Lock vault");
  await click(fresh, "Continue with Kitshn");
  await wait(fresh, "Your vault is ready");
  cli(["list"], [], true);
  cli(["link"], [recovery]);
  assert.equal(cli(["list"]), "");
  await ctx.close();
  ctx = null;
  await stop();
  await start(join(dir, "browser-device"));
  const bundle = spawnSync("bun", ["--no-env-file", "scripts/build.ts"], {
    env: { ...process.env, KITPASS_OUTPUT: dir, KITPASS_URL: url },
  });
  assert.equal(bundle.status, 0);
  ctx = await chromium.launchPersistentContext(join(dir, "browser-profile"), {
    headless: true,
    channel: "chromium",
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--disable-background-networking",
    ],
  });
  ctx.setDefaultTimeout(6000);
  const next = ctx.pages()[0];
  await next.goto(url);
  await click(next, "Continue with Kitshn");
  await wait(next, "Keep your recovery key");
  await click(next, "Cancel");
  await wait(next, "Create your vault");
  assert.equal((await fetch(url + "/_kitshn/kv/me/kitpass")).status, 404);
  await click(next, "Continue with Kitshn");
  await wait(next, "Keep your recovery key");
  const linkCode = await next.locator("code").innerText();
  await click(next, "I saved the key");
  await click(next, "Lock vault");
  await wait(next, "Welcome back");
  await shot(next, "kitshn-unlock");
  await click(next, "Continue with Kitshn");
  await wait(next, "Your vault is ready");
  const addon = await ctx.newPage();
  await addon.goto("chrome-extension://" + ext + "/index.html?full");
  await click(addon, "Continue with Kitshn");
  await wait(addon, "Use your recovery key to link");
  await click(addon, "Use recovery key");
  await addon.locator("input[type=password]").fill("wrong");
  await click(addon, "Link browser");
  await addon.getByRole("alert").waitFor();
  await addon.locator("input[type=password]").fill(linkCode);
  await click(addon, "Link browser");
  await wait(addon, "Your vault is ready");
  await click(addon, "Import");
  await addon.locator("input[type=file]").setInputFiles(mixed);
  await wait(addon, "2 new");
  await click(addon, "Confirm import");
  await wait(addon, "CSV, sample");
  await click(addon, "Security");
  const downloaded = addon.waitForEvent("download");
  await click(addon, "Encrypted backup");
  const fromChrome = join(dir, "extension.kitpass");
  await (await downloaded).saveAs(fromChrome);
  const encrypted = readFileSync(fromChrome, "utf8");
  for (const text of [linkCode, "new.invalid", "replaced", "CSV, sample"])
    assert(!encrypted.includes(text));
  await click(addon, "Shared");
  await wait(addon, "Shared logins");
  await shot(addon, "shared-chrome");
  await click(addon, "Lock vault");
  await click(addon, "Continue with Kitshn");
  await wait(addon, "CSV, sample");
  await addon.evaluate(async () => {
    const { session } = await chrome.storage.session.get("session");
    await chrome.storage.session.set({
      session: { ...session, until: Date.now() - 1 },
    });
    await chrome.alarms.create("lock", { when: Date.now() + 100 });
  });
  await wait(addon, "Welcome back");
  assert(
    await addon.evaluate(
      async () => !(await chrome.storage.session.get("session")).session,
    ),
  );
  await ctx.close();
  ctx = null;
  await stop();
  await start(join(dir, "fresh-restore"));
  ctx = await chromium.launchPersistentContext(join(dir, "fresh-profile"), {
    headless: true,
    channel: "chromium",
  });
  const restorePage = ctx.pages()[0];
  restorePage.setDefaultTimeout(6000);
  await restorePage.goto(url);
  await click(restorePage, "Restore backup");
  await restorePage.locator("input[type=file]").setInputFiles(fromChrome);
  await restorePage.locator("input[type=password]").fill("incorrect");
  await click(restorePage, "Restore a backup");
  await restorePage.getByRole("alert").waitFor();
  await restorePage.locator("input[type=password]").fill(linkCode);
  await click(restorePage, "Restore a backup");
  await wait(restorePage, "Keep your recovery key");
  const replacement = await restorePage.locator("code").innerText();
  assert(replacement !== linkCode);
  assert.equal((await fetch(url + "/_kitshn/kv/me/kitpass")).status, 404);
  await click(restorePage, "I saved the key");
  await wait(restorePage, "CSV, sample");
  cli(["link"], [linkCode], true);
  cli(["link"], [replacement]);
  assert(cli(["list"]).includes("CSV, sample"));
  let writes = 0;
  await restorePage.route("**/_kitshn/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), principalId: "another-user" },
    });
  });
  restorePage.on("request", (r) => {
    if (r.method() === "PUT") writes++;
  });
  await click(restorePage, "Toggle favorite");
  await wait(restorePage, "Welcome back");
  assert.equal(writes, 0);
  await click(restorePage, "Continue with Kitshn");
  await wait(restorePage, "Use your recovery key to link");
  console.log(
    "Switched principal blocked before write and local device access",
  );
  console.log("Chrome encrypted download and fresh browser recovery passed");
  console.log(
    "Device creation, conversion, browser and Chrome linking, rejection and unlock passed",
  );
} finally {
  await ctx?.close();
  fixture.close();
  if (server?.exitCode === null && !server.signalCode) await stop();
  rmSync(dir, { recursive: true, force: true });
}
