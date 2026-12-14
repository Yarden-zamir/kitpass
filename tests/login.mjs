import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "kitpass-login-"));
const binary = join(process.cwd(), "dist/kitpass");
const env = {
  HOME: root,
  PATH: root,
  KITPASS_CONFIG_DIR: root,
  KITSHN_CLOUDFLARED: join(root, "no-browser"),
  KITSHN_SERVER: "http://127.0.0.1:1",
};
const viewer = { memberId: "owner", name: "Alex" };
const state = {
  viewer,
  zone: "sample.invalid",
  pauseMode: "off",
  members: [{ id: "owner", verifier: "person" }],
  cards: [],
};
const helper = join(root, "kitshn");
function fixture() {
  writeFileSync(
    helper,
    `#!/bin/sh
case "$1" in
login)
 echo private-output
 echo '  code: NOPE' >&2
 echo 'kitshn: confirm your passkey in a browser (desktop or phone):' >&2
 echo 'https://private.invalid/' >&2
 echo '  code: DEMO-1234' >&2
 if [ "$MODE" = cancel ]; then trap 'echo stopped > "$HOME/stopped"; exit 1' TERM; /bin/sleep 60; fi
 if [ "$MODE" = dependency ]; then echo 'kitshn login needs cloudflared, and it is not on PATH or in the usual folders.' >&2;exit 1;fi
 if [ "$MODE" = unjoined ]; then echo 'kitshn login --server https://sample.invalid' >&2;exit 1;fi
 if [ "$MODE" = standalone ]; then echo 'no kitshn server named. Pass --server <url>' >&2; exit 1; fi
 if [ "$MODE" = invalid ]; then echo 'KITSHN_CLOUDFLARED names private-file' >&2;exit 1;fi
 if [ "$MODE" = wrong ]; then echo 'different account than your kitshn login' >&2;exit 1;fi
 if [ "$MODE" = timeout ]; then echo 'passkey login expired' >&2;exit 1;fi
 if [ "$MODE" = failed ]; then exit 1; fi
 if [ "$MODE" = strong ]; then [ "$2" = --passkey ] && [ "$#" = 2 ]; else [ "$#" = 1 ]; fi;;
op)
 [ "$2" = state.read ] || exit 1
 if [ "$MODE" = strong ]; then [ "$5" = --passkey ] || exit 1; fi
 if [ "$MODE" = expired ]; then echo 'your kitshn login to sample ended.' >&2;exit 1;fi
 echo '${JSON.stringify(state)}';;
*) exit 1;;
esac
`,
    { mode: 0o700 },
  );
}
async function probe(mode) {
  const strong = ["strong", "cancel", "wrong", "timeout"].includes(mode);
  const child = spawn(binary, ["--sign-in", ...(strong ? ["--passkey"] : [])], {
    env: { ...env, MODE: mode },
    timeout: 6000,
  });
  let out = "",
    err = "";
  child.stdout.on("data", (s) => {
    out += s;
    if (mode === "cancel" && out.includes("DEMO-1234")) child.stdin.end();
  });
  child.stderr.on("data", (s) => (err += s));
  const [status] = await once(child, "close");
  assert.equal(status, 0, mode);
  assert.equal(err, "");
  const data = out
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  if (strong) assert.deepEqual(data.shift(), { code: "DEMO-1234" });
  assert.equal(data.length, 1);
  assert(!out.includes("private"));
  return data[0];
}
try {
  if (!["/usr/local/bin/kitshn", "/opt/homebrew/bin/kitshn"].some(existsSync))
    assert.match((await probe("missing")).error, /Install Kitshn/);
  fixture();
  for (const mode of ["normal", "strong"])
    assert.deepEqual(await probe(mode), {
      account: {
        name: "Alex",
        kind: "person",
        zone: "sample.invalid",
        strong: mode === "strong",
        paused: false,
      },
    });
  assert.match((await probe("unjoined")).error, /Join this computer/);
  assert.match((await probe("standalone")).error, /Join this computer/);
  assert.match((await probe("invalid")).error, /KITSHN_CLOUDFLARED/);
  assert.match((await probe("dependency")).error, /Install cloudflared/);
  assert.match((await probe("wrong")).error, /same account/);
  assert.match((await probe("timeout")).error, /code expired/);
  assert.match((await probe("failed")).error, /did not complete/);
  assert.match((await probe("expired")).error, /Sign in with Kitshn/);
  assert.match((await probe("cancel")).error, /cancelled/);
  assert(existsSync(join(root, "stopped")));
  console.log(
    "Kitshn sign-in, passkey, redaction, missing CLI, denial, failed verification and cancellation passed",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
