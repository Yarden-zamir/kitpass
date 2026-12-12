import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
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
