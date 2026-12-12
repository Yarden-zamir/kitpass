import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
assert(
  process.env.KITSHN_SOURCE,
  "Set KITSHN_SOURCE to a trusted Kitshn checkout.",
);
const dir = mkdtempSync(join(tmpdir(), "kitpass-"));
const data = join(dir, "data"),
  extension = join(dir, "extension");
const pass = "only a test phrase",
  secret = "synthetic-test-value",
  csv = join(dir, "sample.csv"),
  key = join(dir, "key"),
  snapshot = join(dir, "sample.kitpass");
let server, ctx, url;
const fixture = createServer((_req, res) =>
  res
    .writeHead(200, { "content-type": "text/html" })
    .end(
      '<form method="post"><input type="email" autocomplete="username"><input type="password"></form>',
    ),
);
async function start(folder) {
  server = spawn(process.execPath, ["scripts/local.mjs"], {
    env: {
      ...process.env,
      PORT: "0",
      KITPASS_DATA: folder,
      KITSHN_TRY_AS: "use",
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
  const proc = spawnSync("./dist/kitpass", args, {
    env: { ...process.env, KITPASS_URL: url },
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
async function enter(p, pw) {
  await p.locator("input[type=password]").first().fill(pw);
  await click(p, "Unlock");
}
try {
  await start(data);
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
  cli(["init", key], [pass, pass]);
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
  if (process.env.KITPASS_NATIVE) {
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
        env: { ...process.env, KITPASS_URL: url, KITPASS_TEST_CSV: csv },
        stdio: "inherit",
        timeout: 180000,
      },
    );
    assert.equal(native.status, 0);
    console.log("Native GPUI window and CLI passed");
  }
  const build = spawnSync("bun", ["scripts/build.ts"], {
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
  await shot(web, "unlock");
  await enter(web, "wrong");
  await web.getByRole("alert").waitFor();
  await enter(web, pass);
  await wait(web, "Updated");
  await shot(web, "vault");
  await click(web, "New login");
  await web.getByLabel("Title").fill("New item");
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
  await enter(full, pass);
  await wait(full, "Fixture");
  await click(full, "Generator");
  await wait(full, "Password generator");
  await click(full, "Import");
  await full.locator("input[type=file]").setInputFiles(csv);
  await wait(full, "0 new · 0 changed");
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
            (b.title === name || b.textContent === name) &&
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
          .find((b) => b.title === name || b.textContent === name)
          .click(),
      name,
    );
  }
  await popup();
  if (process.env.KITPASS_SHOTS) {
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
          join(process.env.KITPASS_SHOTS, "popup.png"),
          Buffer.from(image, "base64"),
        );
      await cdp.detach();
    }
  }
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
  await page
    .locator("form")
    .evaluate((e) => (e.action = "https://foreign.invalid/"));
  await button("Fill");
  await full.waitForFunction(() =>
    chrome.extension
      .getViews({ type: "popup" })[0]
      .document.querySelector(".error"),
  );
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
  await button("Lock");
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
  cli(
    ["recover", join(dir, "new-key")],
    [readFileSync(key, "utf8").trim(), pass + "2", pass + "2"],
  );
  cli(["list"], [pass], true);
  assert.equal(cli(["get", id], [pass + "2"]), "changed-test");
  await stop();
  await start(join(dir, "restore"));
  cli(["restore", snapshot], ["", pass]);
  assert.equal(cli(["get", id], [pass]), secret);
  console.log("Recovery and encrypted restore passed");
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
  for (const field of await fresh.locator("input[type=password]").all())
    await field.fill(pass);
  await click(fresh, "Create your vault");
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
  cli(["list"], [pass], true);
  cli(["list"], [pass + "3"]);
  console.log("Web creation, idle lock and recovery passed");
} catch (error) {
  for (const [i, page] of (ctx?.pages() ?? []).entries())
    await shot(page, "failed" + i).catch(() => {});
  console.log(ctx?.pages().map((p) => p.url()));
  throw error;
} finally {
  await ctx?.close();
  fixture.close();
  if (server?.exitCode === null && !server.signalCode) await stop();
  rmSync(dir, { recursive: true, force: true });
}
