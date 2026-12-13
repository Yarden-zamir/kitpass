import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };

const root = mkdtempSync(join(tmpdir(), "kitpass-site-"));
const url = "https://example.invalid:8443",
  token = "synthetic-build-marker",
  card = "synthetic-card-marker";
function build(env, webOnly = true) {
  return spawnSync(
    "bun",
    ["--no-env-file", "scripts/build.ts", ...(webOnly ? ["--web"] : [])],
    {
      env: {
        PATH: process.env.PATH,
        HOME: root,
        KITPASS_OUTPUT: root,
        KITPASS_ACCESS_TOKEN: token,
        ...env,
      },
      timeout: 30000,
    },
  ).status;
}
try {
  assert.equal(build({ KITPASS_PASSKEY: "true" }), 1);
  assert.equal(build({ KITPASS_CARD: card }, false), 1);
  assert.equal(build({ KITPASS_URL: "http://example.invalid" }, false), 1);
  const settings = {
    KITPASS_CARD: card,
    KITPASS_PASSKEY: "1",
    KITPASS_URL: url,
  };
  assert.equal(build(settings), 0);
  assert(!existsSync(join(root, "extension")));
  const web = join(root, "web");
  const files = readdirSync(web, {
    recursive: true,
    withFileTypes: true,
  }).filter((f) => f.isFile());
  assert.equal(files.length, 12);
  for (const f of files) {
    const content = readFileSync(join(f.parentPath, f.name));
    for (const marker of [url, token, card, "KITPASS_TEST_KEYS", process.cwd()])
      assert(!content.includes(marker));
  }
  assert(
    readFileSync(join(web, "app.js"), "utf8").includes(
      "/_kitshn/login/passkey",
    ),
  );
  assert.equal(build({}, false), 0);
  const native = JSON.parse(
    readFileSync(join(root, "extension", "manifest.json")),
  );
  assert.deepEqual(native.host_permissions, []);
  assert(native.permissions.includes("nativeMessaging"));
  for (const name of ["app.js", "worker.js"])
    assert(!readFileSync(join(root, "extension", name)).includes(token));
  assert.equal(build(settings, false), 0);
  const manifest = JSON.parse(
    readFileSync(join(root, "extension", "manifest.json")),
  );
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.host_permissions, ["https://example.invalid/*"]);
  assert.equal(manifest.manifest_version, 3);
  const worker = readFileSync(join(root, "extension", "worker.js"), "utf8");
  assert(
    worker.includes(url) && !worker.includes(token) && !worker.includes(card),
  );
  writeFileSync(join(web, "stale.csv"), "synthetic");
  assert.equal(build(settings), 1);
  console.log(
    "Site-only output, clean assets, passkey settings, origin and stale output checks passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
