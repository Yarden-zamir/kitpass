// For local builds from this checkout only. An ad hoc signature cannot identify a publisher.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  renameSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import assert from "node:assert/strict";
import pkg from "../package.json" with { type: "json" };

function inspect(app) {
  assert(lstatSync(app).isDirectory(), "Expected a local app directory");
  const root = join(app, "Contents");
  for (const file of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  }))
    assert(file.isFile() || file.isDirectory(), "Unexpected bundle link");
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", "--deep", app], {
    stdio: "pipe",
  });
  const signature = spawnSync("/usr/bin/codesign", ["-dv", app], {
    encoding: "utf8",
  });
  assert(
    signature.status === 0 && signature.stderr.includes("Signature=adhoc"),
    "Expected a local ad hoc build",
  );
  const info = JSON.parse(
    execFileSync("/usr/bin/plutil", [
      "-convert",
      "json",
      "-o",
      "-",
      join(root, "Info.plist"),
    ]),
  );
  assert.equal(info.CFBundleIdentifier, "com.kitshn.kitpass");
  assert.equal(info.CFBundleExecutable, "Kitpass");
  assert.equal(info.CFBundleIconFile, "Kitpass.icns");
  assert.equal(
    readFileSync(join(root, "Resources/Kitpass.icns"))
      .subarray(0, 4)
      .toString(),
    "icns",
  );
  assert.deepEqual(readdirSync(join(root, "MacOS")).sort(), [
    "Kitpass",
    "kitpass-cli",
  ]);
  assert.match(info.CFBundleShortVersionString, /^\d+\.\d+\.\d+$/);
  const build = Number(info.CFBundleVersion);
  assert(Number.isSafeInteger(build) && build > 0);
  return { version: info.CFBundleShortVersionString, build };
}

// Only execute binaries we just built. Never launch a downloaded candidate here.
export function checkLocalBuild(app) {
  const info = inspect(app);
  assert.equal(info.version, pkg.version);
  const home = mkdtempSync(join(dirname(app), ".smoke-"));
  try {
    const run = (name, arg, input) =>
      execFileSync(join(app, "Contents/MacOS", name), [arg], {
        env: { HOME: home, PATH: "/usr/bin:/bin", KITPASS_CONFIG_DIR: home },
        input,
        encoding: "utf8",
        timeout: 10000,
      }).trim();
    for (const binary of ["Kitpass", "kitpass-cli"])
      assert.equal(run(binary, "--version"), pkg.version);
    assert.deepEqual(
      JSON.parse(run("kitpass-cli", "--desktop", '{"action":"status"}')),
      { choose: true },
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  return info;
}
export function promote(candidate, dest) {
  const next = checkLocalBuild(candidate);
  const previous = existsSync(dest) ? inspect(dest) : null;
  if (previous) {
    const order = next.version.localeCompare(previous.version, "en", {
      numeric: true,
    });
    assert(
      (order > 0 && next.build > previous.build) ||
        (order === 0 && next.build === previous.build),
      "Refusing downgrade or inconsistent build number",
    );
  }
  const old = join(dirname(candidate), "Previous.app");
  assert(!existsSync(old));
  if (previous) renameSync(dest, old);
  try {
    renameSync(candidate, dest);
    inspect(dest);
  } catch (error) {
    if (existsSync(dest)) renameSync(dest, candidate);
    if (previous) renameSync(old, dest);
    throw error;
  }
}
