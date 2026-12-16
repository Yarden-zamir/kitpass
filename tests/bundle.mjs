import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { promote, checkLocalBuild } from "../scripts/package-check.mjs";

assert.equal(process.platform, "darwin", "Use a Mac for bundle checks");
const root = mkdtempSync(join(tmpdir(), "kitpass-bundle-"));
const published = "dist/Kitpass.app";
const installed = join(root, "Kitpass.app");
const stage = join(root, "build");
const candidate = join(stage, "Kitpass.app");
const info = (app) => join(app, "Contents/Info.plist");
async function checkChromeFolder() {
  const home = join(root, "Sample home");
  const library = join(home, "Library/Application Support");
  const folder = join(library, "Kitpass/Chrome");
  const host = join(
    library,
    "Google/Chrome/NativeMessagingHosts/com.kitshn.kitpass.json",
  );
  const cli = resolve(installed, "Contents/MacOS/kitpass-cli");
  const env = {
    HOME: home,
    CFFIXED_USER_HOME: home,
    TMPDIR: root,
    KITPASS_CONFIG_DIR: home,
    PATH: "/usr/bin:/bin",
  };
  const desktop = (action, fields = {}) =>
    JSON.parse(
      execFileSync(cli, ["--desktop"], {
        input: JSON.stringify({ action, ...fields }),
        env,
        timeout: 10000,
      }),
    );
  mkdirSync(home);
  const status = () => desktop("chrome-status").chrome;
  const initial = status();
  assert.equal(initial.linked, false);
  assert.equal(initial.suggested, undefined);
  assert.match(initial.revision, /^[a-f0-9]{64}$/);
  cpSync("dist/extension", folder, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json")));
  if (manifest.host_permissions.length) {
    assert.deepEqual(status(), initial);
    return;
  }
  const id = status().suggested;
  assert.match(id, /^[a-p]{32}$/);
  assert(!existsSync(host));
  let revision = initial.revision;
  const link = (overrides = {}) =>
    desktop("chrome-link", {
      id,
      route: "",
      revision,
      linkFolder: true,
      ...overrides,
    });
  const unlink = (state) =>
    desktop("chrome-unlink", { revision: state.revision });
  assert.match(link().error, /Choose a vault/);
  assert(!existsSync(host));
  writeFileSync(
    join(home, "connection.json"),
    JSON.stringify({ vault: "sample", passkey: false }),
  );
  assert.match(link({ items: true }).error, /link changed/);
  assert(!existsSync(host));
  // Chrome setup can open before Kitshn signs in and sets the main window's route.
  const panel = desktop("chrome-status", { route: "" });
  assert.equal(panel.linkRoute, "Kitshn vault · sample");
  revision = panel.chrome.revision;
  const script = join(folder, "worker.js");
  const original = readFileSync(script);
  const changed = Buffer.from(original);
  changed[0] ^= 1;
  writeFileSync(script, changed);
  assert.equal(status().suggested, undefined);
  assert.match(link().error, /changed/);
  rmSync(script);
  symlinkSync(resolve("dist/extension/worker.js"), script);
  assert.equal(status().suggested, undefined);
  rmSync(script);
  writeFileSync(script, original);
  writeFileSync(join(folder, "extra.js"), "");
  assert.equal(status().suggested, undefined);
  rmSync(join(folder, "extra.js"));
  assert.match(
    link({ id: id === "a".repeat(32) ? "b".repeat(32) : "a".repeat(32) }).error,
    /changed/,
  );
  assert(!existsSync(host));
  const result = link().chrome;
  assert(
    result.current &&
      !result.secrets &&
      !result.values &&
      result.extension === id,
  );
  assert.deepEqual(JSON.parse(readFileSync(host)).allowed_origins, [
    "chrome-extension://" + id + "/",
  ]);
  assert.match(link({ items: true }).error, /changed/);
  assert(!status().values);
  if (process.env.KITPASS_CHROME) {
    const { chromium } = await import("playwright");
    // Give Chromium the disposable Google Chrome directory with the actual
    // registration. It has no access to a personal browser profile.
    const context = await chromium.launchPersistentContext(
      join(library, "Google/Chrome"),
      {
        headless: true,
        channel: "chromium",
        env,
        args: [
          "--disable-extensions-except=" + folder,
          "--load-extension=" + folder,
          "--disable-background-networking",
        ],
      },
    );
    try {
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker", { timeout: 10000 }));
      assert.equal(new URL(worker.url()).host, id);
      const actual = await worker.evaluate(() =>
        chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
          action: "vault.status",
        }),
      );
      assert.deepEqual(actual, {
        vault: "sample",
        passkey: false,
        secrets: false,
        values: false,
      });
      console.log(
        "Chromium loaded the recognized folder and reached the bundled vault-only host",
      );
    } finally {
      await context.close();
    }
  }
  assert.equal(unlink(result).chrome.suggested, id);
  assert(!existsSync(host));
  rmSync(join(home, "connection.json"));
  revision = status().revision;
  const noVault = link({
    items: true,
    route: "independent.example.invalid",
  }).chrome;
  assert.equal(noVault.values, true);
  writeFileSync(
    join(home, "connection.json"),
    JSON.stringify({ vault: "next", passkey: false }),
  );
  const stale = status();
  assert(stale.linked && !stale.current && stale.suggested === id);
  assert.match(unlink(noVault).error, /link changed/);
  revision = stale.revision;
  const replacement = link().chrome;
  assert(replacement.current && !replacement.secrets && !replacement.values);
  // A stale panel cannot replace a different manual link or unlink it.
  const alternate = "ab".repeat(16);
  assert.notEqual(alternate, id);
  const manual = link({
    linkFolder: false,
    revision: replacement.revision,
    id: alternate,
  }).chrome;
  assert.equal(manual.extension, alternate);
  assert.match(
    link({ linkFolder: false, revision: replacement.revision }).error,
    /link changed/,
  );
  assert.match(unlink(replacement).error, /link changed/);
  assert.equal(status().extension, alternate);
  assert.equal(unlink(manual).chrome.suggested, id);
  assert(!existsSync(host));
  // Multi-browser linking: installed Chrome Canary and Chromium-family browsers
  // receive identical manifests, drift marks the link stale, symlinks are ignored,
  // and unlink removes every browser registration.
  const canaryDir = join(library, "Google/Chrome Canary");
  const canaryHost = join(
    canaryDir,
    "NativeMessagingHosts/com.kitshn.kitpass.json",
  );
  const braveDir = join(library, "BraveSoftware/Brave-Browser");
  const braveHost = join(
    braveDir,
    "NativeMessagingHosts/com.kitshn.kitpass.json",
  );
  const symlinkedEdge = join(library, "Microsoft Edge");
  const decoy = join(root, "decoy-browser");
  mkdirSync(canaryDir, { recursive: true });
  mkdirSync(decoy, { recursive: true });
  symlinkSync(decoy, symlinkedEdge);
  const multiStatus = status();
  assert.deepEqual(multiStatus.browsers, [
    "Google Chrome",
    "Google Chrome Canary",
  ]);
  revision = multiStatus.revision;
  const multiLinked = link().chrome;
  assert(multiLinked.current && multiLinked.extension === id);
  assert(existsSync(host) && existsSync(canaryHost));
  assert.equal(readFileSync(canaryHost, "utf8"), readFileSync(host, "utf8"));
  assert(!existsSync(join(decoy, "NativeMessagingHosts/com.kitshn.kitpass.json")));
  if (process.env.KITPASS_CHROME) {
    const { chromium } = await import("playwright");
    const context = await chromium.launchPersistentContext(canaryDir, {
      headless: true,
      channel: "chromium",
      env,
      args: [
        "--disable-extensions-except=" + folder,
        "--load-extension=" + folder,
        "--disable-background-networking",
      ],
    });
    try {
      const worker =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker", { timeout: 10000 }));
      assert.equal(new URL(worker.url()).host, id);
      const actual = await worker.evaluate(() =>
        chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
          action: "vault.status",
        }),
      );
      assert.deepEqual(actual, {
        vault: "next",
        passkey: false,
        secrets: false,
        values: false,
      });
      console.log(
        "Chromium loaded the recognized folder from Chrome Canary profile and reached the bundled host",
      );
    } finally {
      await context.close();
    }
  }
  // Installing another browser later makes the link require relink to cover it.
  mkdirSync(braveDir, { recursive: true });
  const drifted = status();
  assert(drifted.linked && !drifted.current && drifted.suggested === id);
  assert.deepEqual(drifted.browsers, [
    "Google Chrome",
    "Google Chrome Canary",
    "Brave",
  ]);
  revision = drifted.revision;
  const synced = link().chrome;
  assert(synced.current && existsSync(braveHost));
  assert.equal(readFileSync(braveHost, "utf8"), readFileSync(host, "utf8"));
  assert.equal(unlink(synced).chrome.linked, false);
  assert(!existsSync(host) && !existsSync(canaryHost) && !existsSync(braveHost));
  console.log(
    "Mac extension folder, consent, file changes and registration checks passed",
  );
}
function modify(app, changes) {
  for (const [field, value] of Object.entries(changes))
    execFileSync("plutil", ["-replace", field, "-string", value, info(app)]);
  execFileSync("codesign", ["--force", "--sign", "-", app], { stdio: "pipe" });
}
try {
  const { version, build } = checkLocalBuild(published);
  mkdirSync(stage);
  const config = join(root, "connection.json");
  writeFileSync(config, "synthetic");
  cpSync(published, installed, { recursive: true });
  modify(installed, {
    CFBundleVersion: String(build - 1),
    CFBundleShortVersionString: "0.1.0",
  });
  cpSync(published, candidate, { recursive: true });
  promote(candidate, installed);
  assert(!existsSync(candidate));
  assert.equal(checkLocalBuild(installed).version, version);
  await checkChromeFolder();
  rmSync(join(stage, "Previous.app"), { recursive: true });
  cpSync(published, candidate, { recursive: true });
  promote(candidate, installed);
  rmSync(join(stage, "Previous.app"), { recursive: true });
  cpSync(published, candidate, { recursive: true });
  const icon = (app) => join(app, "Contents/Resources/Kitpass.icns");
  appendFileSync(icon(candidate), "tampered");
  assert.throws(() => promote(candidate, installed), /codesign/);
  copyFileSync(icon(published), icon(candidate));
  modify(candidate, { CFBundleIdentifier: "invalid.example" });
  assert.throws(() => promote(candidate, installed), /com.kitshn.kitpass/);
  modify(candidate, { CFBundleIdentifier: "com.kitshn.kitpass" });
  checkLocalBuild(installed);
  modify(installed, {
    CFBundleVersion: String(build + 1),
    CFBundleShortVersionString: "1.0.0",
  });
  const before = readFileSync(info(installed));
  assert.throws(() => promote(candidate, installed), /downgrade/);
  assert.deepEqual(readFileSync(info(installed)), before);
  assert.equal(readFileSync(config, "utf8"), "synthetic");
  console.log(
    "Local bundle checks, upgrade, rebuild, tamper, identity and downgrade checks passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
