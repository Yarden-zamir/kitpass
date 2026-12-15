// A synthetic slow Kitshn endpoint makes serial calls and full-vault reads measurable.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "kitpass-everyday-"));
const binary = join(process.cwd(), "dist/kitpass");
const entries = new Map(
  Array.from({ length: 256 }, (_, i) => [
    "KITPASS_" + i.toString().padStart(32, "0"),
    JSON.stringify({
      name: "Sample " + i,
      origin: "https://site" + i + ".invalid",
      username: "demo",
      password: "fixture-only-" + i,
    }),
  ]),
);
const card = {
  id: "daily",
  name: "Personal",
  roomId: "desk",
  publicView: false,
  capabilities: { values_meta: { config: { allowInPreviews: false } } },
  grants: [
    {
      name: "Alex",
      leafId: "demo",
      level: "control",
      ops: null,
      asks: null,
      needsPasskey: false,
      endsAt: null,
      verifier: "person",
    },
  ],
  wires: [],
};
const state = {
  viewer: { memberId: "demo", name: "Alex" },
  members: [{ id: "demo", name: "Alex", kind: "leaf", verifier: "person" }],
  zone: "example.invalid",
  pauseMode: "off",
  rooms: [{ id: "desk", name: "Work" }],
  cards: [card],
  myAsks: [],
  asksToAnswer: [],
};
const keys = [...entries.keys()];
const calls = [];
let pauseOnProof = false;
let pending = 0,
  parallel = 0;
const fixture = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const op = req.url.split("/").at(-1);
  const proof = req.url.startsWith("/op/passkey/");
  calls.push({
    op,
    proof,
    reads:
      body.keys?.length ??
      (op.endsWith(".read") && op !== "state.read" ? 1 : 0),
  });
  pending++;
  parallel = Math.max(pending, parallel);
  await new Promise((resolve) => setTimeout(resolve, 40));
  pending--;
  let data;
  if (op === "state.read")
    data = proof && pauseOnProof ? { ...state, pauseMode: "pause" } : state;
  else if (op === "deploy.context")
    data = { stores: { daily: { secrets: keys, values: ["HOME_CITY"] } } };
  else if (op === "secrets.list" && body.cardId === "guarded")
    data = { keys: [{ key: "API_KEY", secret: true }] };
  else if (op === "secrets.list")
    data = {
      keys: keys.map((key) => ({
        key,
        secret: true,
        allowInPreviews: false,
        previewOverride: false,
      })),
    };
  else if (op === "secrets.inject")
    data = {
      values: Object.fromEntries(body.keys.map((k) => [k, entries.get(k)])),
      secretKeys: body.keys,
      offlineCacheTtlMs: null,
    };
  else if (op === "secrets.read") data = { value: entries.get(body.key) };
  else if (op === "values.read") data = { value: "Sample city" };
  else throw Error("Unexpected operation");
  res
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ ok: true, data }));
});
fixture.listen(0, "127.0.0.1");
await once(fixture, "listening");
const env = {
  HOME: root,
  KITPASS_CONFIG_DIR: root,
  PATH: process.env.PATH,
  KITPASS_VAULT: "daily",
  KITSHN_TOKEN: "demo:synthetic",
  KITSHN_SERVER: "http://127.0.0.1:" + fixture.address().port,
};
const desktop = async (exe, request) => {
  const child = spawn(exe, ["--desktop"], { env, timeout: 30000 });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(chunk));
  child.stdin.end(
    JSON.stringify({ route: "Kitshn vault · daily", ...request }),
  );
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  return JSON.parse(Buffer.concat(chunks));
};
async function time(exe, label) {
  const call = (req) => desktop(exe, req);
  const timings = [];
  parallel = 0;
  calls.length = 0;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const { home } = await call({ action: "home" });
    assert.equal(home.vaults.length, 1);
    if (exe === binary) assert.equal(home.unlock, false);
    timings.push(Math.round(performance.now() - start));
  }
  assert.equal(
    calls.reduce((n, c) => n + c.reads, 0),
    0,
  );
  if (exe === binary) {
    assert.equal(calls.length, 6);
    assert(calls.every((c) => !c.proof));
  }
  console.log(
    label,
    "discovery median",
    timings.sort((a, b) => a - b)[1],
    "ms, max parallel requests",
    parallel,
  );
  const session = await call({ action: "unlock" });
  const account = session.items.find((item) => item.id === keys[73]);
  assert.ok(account);
  assert.ok(!JSON.stringify(session).includes("fixture-only-"));
  const request = {
    action: "copy",
    stamp: session.stamp,
    scope: session.scope,
    account,
    id: account.id,
  };
  timings.length = 0;
  for (let i = 0; i < 3; i++) {
    calls.length = 0;
    const start = performance.now();
    const answer = await call(request);
    assert.ok(answer.copy === "fixture-only-73");
    timings.push(Math.round(performance.now() - start));
  }
  console.log(
    label,
    "copy median",
    timings.sort((a, b) => a - b)[1],
    "ms,",
    calls.length,
    "operations,",
    calls.reduce((n, c) => n + c.reads, 0),
    "login reads",
  );
  if (exe !== binary) return;
  assert.equal(parallel, 2);
  assert.deepEqual(calls, [
    { op: "state.read", reads: 0, proof: false },
    { op: "secrets.list", reads: 0, proof: false },
    { op: "secrets.read", reads: 1, proof: false },
  ]);
  const updated = JSON.parse(entries.get(account.id));
  entries.set(account.id, JSON.stringify({ ...updated, username: "changed" }));
  const changed = await call(request);
  assert.ok(changed.lock && !changed.copy);
  entries.set(account.id, JSON.stringify(updated));
  card.grants[0].endsAt = Date.now() - 1;
  calls.length = 0;
  const expired = await call(request);
  assert.ok(expired.lock && !expired.copy);
  assert.deepEqual(
    calls.map((c) => c.op),
    ["state.read"],
  );
  card.grants[0].endsAt = null;
  const { home } = await call({ action: "home" });
  assert.equal(home.catalog.entries.length, 1);
  const row = home.catalog.entries[0];
  const value = {
    action: "secret",
    scope: home.catalog.scope,
    cardId: row.cardId,
    secretKey: row.key,
    access: row.access,
    kind: row.kind,
  };
  calls.length = 0;
  assert.equal((await call(value)).copy, "Sample city");
  assert.deepEqual(
    calls.map((c) => c.op),
    ["state.read", "values.read"],
  );
  state.pauseMode = "pause";
  assert.ok((await call(value)).lock);
  state.pauseMode = "off";
  assert.ok((await call({ ...value, secretKey: keys[0] })).lock);
  // A stronger route must obey Pause too. Never request the protected index
  // if the passkey probe reports a new Pause or a different account.
  card.grants[0].needsPasskey = true;
  pauseOnProof = true;
  calls.length = 0;
  const paused = await call({ action: "home" });
  assert.match(paused.error, /paused/);
  assert(!paused.home);
  assert.deepEqual(
    calls.filter((c) => c.proof).map((c) => c.op),
    ["state.read"],
  );
  pauseOnProof = false;
  state.members[0].verifier = "place";
  calls.length = 0;
  const machine = await call({ action: "home" });
  assert.equal(machine.home.account.kind, "place");
  assert.equal(machine.home.unlock, false);
  assert(calls.every((c) => !c.proof));
  state.members[0].verifier = "person";
  card.grants[0].needsPasskey = false;
  const wrapper = join(root, "kitshn");
  const path = findKitshn();
  function findKitshn() {
    return process.env.PATH.split(":")
      .map((d) => join(d, "kitshn"))
      .find((p) => existsSync(p));
  }
  assert.ok(path && !path.includes("'"));
  function failProof(op, expired = true) {
    const condition = op ? ' && [ "$2" = ' + op + " ]" : "";
    const reason = expired ? "kitshn login --passkey" : "unavailable";
    writeFileSync(
      wrapper,
      `#!/bin/sh
if [ "$5" = --passkey ]${condition}; then echo '${reason}' >&2; exit 1; fi
exec '${path}' "$@"
`,
      { mode: 0o700 },
    );
  }
  env.PATH = root + ":" + env.PATH;
  // A stale proof or an unavailable index must not block the ordinary
  // HOME_CITY on an unrelated card. Never retry an explicit protected action.
  state.cards.push({
    ...card,
    id: "guarded",
    name: "Guarded",
    capabilities: {},
    grants: [
      { ...card.grants[0], ops: ["secrets.read.*"], needsPasskey: true },
    ],
  });
  for (const op of ["state.read", "deploy.context", "secrets.list"]) {
    const expired = op === "secrets.list";
    failProof(op, expired);
    calls.length = 0;
    const result = await call({ action: "home" });
    assert.equal(result.home.account.strong, false);
    assert.equal(result.home.unlock, true);
    assert.deepEqual(
      result.home.catalog.entries.map((e) => e.key),
      ["HOME_CITY"],
    );
    assert(!calls.some((c) => c.reads || c.op === "secrets.list"));
    assert.equal(
      calls.filter((c) => c.op === "state.read" && !c.proof).length,
      op === "state.read" ? 1 : 2,
    );
    if (expired) assert.equal(result.home.notice, "");
    else assert.match(result.home.notice, /Refresh to try again/);
    calls.length = 0;
    const explicit = await call({ action: "home", strong: true });
    assert(!calls.some((c) => !c.proof));
    if (expired) assert.equal(explicit.auth, "passkey");
    else assert(explicit.error || explicit.home.notice);
  }
  // A protected list can time out even though this card's ordinary secret
  // wildcard still provides names. Distinguish a failed check from no keys.
  state.cards[1].grants = [
    { ...card.grants[0], ops: ["secrets.read.*"] },
    { ...card.grants[0], ops: ["secrets.list"], needsPasskey: true },
  ];
  failProof("secrets.list", false);
  calls.length = 0;
  const fallback = await call({ action: "home" });
  assert.equal(fallback.home.account.strong, false);
  assert.match(fallback.home.notice, /Refresh to try again/);
  assert.deepEqual(
    fallback.home.catalog.entries.map((e) => e.key),
    ["API_KEY", "HOME_CITY"],
  );
  assert.deepEqual(
    calls.filter((c) => c.op === "secrets.list").map((c) => c.proof),
    [false],
  );
  assert(!calls.some((c) => c.reads));
  calls.length = 0;
  assert.match(
    (await call({ action: "home", strong: true })).error,
    /passkey session/,
  );
  assert(calls.every((c) => c.proof));
  state.cards.pop();
  failProof("");
  const renew = await call({
    action: "home",
    strong: true,
    resume: true,
    viewer: home.viewer,
  });
  assert.equal(renew.home.account.strong, false);
  assert.equal((await call({ action: "home", strong: true })).auth, "passkey");
  env.KITPASS_PASSKEY = "1";
  assert.equal(
    (await call({ action: "home", strong: true, resume: true })).auth,
    "passkey",
  );
  console.log(
    "Changed account, expired access, Pause and optional vs required passkey renewal passed",
  );
}
try {
  if (process.env.KITPASS_BASELINE)
    await time(process.env.KITPASS_BASELINE, "Baseline");
  await time(binary, "Kitpass");
} finally {
  fixture.close();
  rmSync(root, { recursive: true, force: true });
}
