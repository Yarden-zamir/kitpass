// Exercise the joined Kitshn executable against an isolated /op fixture. No machine credentials.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "kitpass-card-"));
const managed = process.env.KITPASS_MANAGED === "1";
const binary = managed
  ? join(process.cwd(), "dist/kitpass")
  : join(root, "test-cli");
let version = 0,
  value = null,
  now = Date.now(),
  deny = false,
  ask = false,
  onceRead = false,
  stopPrivate = false,
  previewOverride = false,
  stopWire = false;
const calls = [],
  secrets = new Map();
const store = {
  id: "shared",
  roomId: "room",
  name: "Shared logins",
  publicView: false,
  capabilities: { values_meta: { config: { allowInPreviews: false } } },
  wires: [],
  grants: [
    {
      leafId: "member",
      name: "Member",
      level: "control",
      ops: null,
      asks: null,
      needsPasskey: false,
      endsAt: null,
      on: "Personal",
    },
  ],
};
store.grants.push({ ...store.grants[0], leafId: "approver", name: "Approver" });
const state = {
  viewer: { memberId: "member", name: "Member" },
  zone: "vault.example.invalid",
  pauseMode: "off",
  rooms: [
    {
      id: "room",
      name: "Personal",
      wires: [
        {
          id: "own",
          who: "member",
          whoName: "Member",
          level: "control",
          ops: null,
          asks: null,
          needsPasskey: false,
          endsAt: null,
        },
      ],
    },
  ],
  cards: [store],
  members: ["member", "friend", "approver", "everyone"].map((id) => ({
    id,
    kind: "leaf",
    name: id,
    externalId: id + "@example.invalid",
    verifier: id === "everyone" ? "everyone" : "person",
    memberIds: [],
  })),
  myAsks: [],
  asksToAnswer: [],
};
const makeGrant = (ops, extra = {}) => ({ ...store.grants[0], ops, ...extra });
const toolsCard = {
  ...store,
  id: "tools",
  name: "Build tools",
  capabilities: {},
  grants: [
    makeGrant(null, { level: "view" }),
    makeGrant(["secrets.list", "secrets.read.DIRECT"], { on: "room:room" }),
    makeGrant(["secrets.read.APPROVAL"], { asks: "approver" }),
    makeGrant(["secrets.read.PROOF"], { needsPasskey: true }),
    makeGrant(["secrets.read.LOCKED"], { endsAt: now - 1 }),
    makeGrant(["secrets.read.LOCKED"], { leafId: "someone-else" }),
  ],
};
const hidden = {
  ...toolsCard,
  id: "hidden",
  name: "Design",
  grants: [makeGrant(null, { level: "view" })],
};
const single = {
  ...toolsCard,
  id: "single",
  name: "Release",
  grants: [makeGrant(["secrets.read.ONE"], { asks: "approver" })],
};
let approved = false;
if (managed) state.cards.push(toolsCard, hidden, single);
const api = createServer(async (req, res) => {
  if (req.method !== "POST") return res.writeHead(404).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks));
  const op = req.url.split("/").at(-1);
  calls.push({ path: req.url, op, key: body.key });
  const send = (obj) =>
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify(obj));
  const ok = (data) => send({ ok: true, data });
  const refuse = () =>
    send({
      ok: false,
      error: {
        code: "refused",
        message: "fixture-error-that-must-stay-private",
      },
    });
  if (deny) return refuse();
  if (ask) return send({ ok: false, askId: "test-ask" });
  if (op === "card.create") {
    assert.deepEqual(body, {
      name: "Fresh",
      roomId: "room",
      placeId: null,
      capabilities: { values_meta: { allowInPreviews: false } },
    });
    state.cards.push({ ...store, id: "fresh", name: body.name });
    return ok({ cardId: "fresh", changeId: "change" });
  }
  if (op === "state.read") return ok(state);
  if (op === "deploy.context")
    return ok({
      stores: {
        tools: {
          secrets: [
            "DIRECT",
            "LOCKED",
            "APPROVAL",
            "PROOF",
            "KITPASS_BACKUP_X",
            "KITPASS_RESTORE",
            "preview:OTHER",
          ],
          values: ["PLAIN"],
        },
        hidden: { secrets: ["HIDDEN_NAME"], values: [] },
        shared: { secrets: [...secrets.keys()], values: [] },
        unseen: { secrets: ["INVISIBLE"], values: [] },
      },
    });
  if (op === "secrets.list" && body.cardId === "narrow")
    return ok({
      keys: [
        { key: "LIMITED", secret: true },
        { key: "PLAIN", secret: false },
      ],
    });
  if (op === "secrets.read" && body.cardId === "tools") {
    if (body.key === "APPROVAL") {
      if (!approved) return send({ ok: false, askId: "approval" });
      approved = false;
    } else if (
      body.key !== "DIRECT" &&
      !(body.key === "PROOF" && req.url.startsWith("/op/passkey/"))
    )
      return refuse();
    return ok({ value: "synthetic-login-value" });
  }
  if (op === "action.run") {
    assert.equal(body.action, "sample_check");
    assert.equal(body.detach, true);
    return ok({ kind: "started", jobId: "job" });
  }
  if (op === "ask.read")
    return ok({
      state: "pending",
      expiresAt: now + 60000,
      requestedDuration: "once",
      askUrl: "https://kitshn.example.invalid/ask/" + body.askId,
    });
  if (op === "wire.delete") {
    store.wires = store.wires.filter((w) => w.id !== body.wireId);
    return ok({ changeId: "removed" });
  }
  if (op === "wire.set") {
    if (stopWire) return refuse();
    assert.equal(body.targetId, "shared");
    assert.equal(body.targetKind, "card");
    assert.equal(body.wireId, null);
    const id = "wire-" + calls.length;
    store.wires.push({ ...body, id, whoName: body.who });
    return ok({ wireId: id, changeId: "created" });
  }
  if (op.startsWith("site.")) {
    assert.equal(body.cardId, "site");
    assert.equal(body.key, "kitpass");
    if (op === "site.kv_set") {
      if (body.ifVersion !== version) return refuse();
      version++;
      value = body.value;
    }
    return ok({ version, value, updatedBy: null, updatedAt: null });
  }
  assert.equal(body.cardId, "shared");
  if (op === "secrets.inject") {
    assert(
      managed && body.keys.length > 0 && body.keys.every((k) => secrets.has(k)),
    );
    return ok({
      values: Object.fromEntries(body.keys.map((k) => [k, secrets.get(k)])),
      secretKeys: body.keys,
      offlineCacheTtlMs: null,
    });
  }
  if (op === "secrets.list" && state.viewer.memberId === "friend")
    return refuse();
  if (op === "secrets.read" && state.viewer.memberId === "friend") {
    if (
      onceRead &&
      store.wires.some((w) => w.ops.includes("secrets.read." + body.key))
    ) {
      onceRead = false;
      return ok({ value: secrets.get(body.key) });
    }
    return send({ ok: false, askId: "test-ask" });
  }
  if (op === "secrets.list")
    return ok({
      keys: Array.from(secrets.keys(), (key) => ({
        key,
        secret: true,
        allowInPreviews: false,
        previewOverride,
      })),
    });
  if (op === "secrets.set") {
    assert.equal(body.preview, false);
    if (stopPrivate && body.key.startsWith("KITPASS_PRIVATE_")) return refuse();
    secrets.set(body.key, body.value);
    return ok({});
  }
  if (op === "secrets.read") {
    if (managed && state.viewer.memberId === "member")
      return ok({ value: secrets.get(body.key) });
    if (
      !store.wires.some(
        (w) => w.ops.includes("secrets.read." + body.key) && now < w.endsAt,
      )
    )
      return refuse();
    return ok({ value: secrets.get(body.key) });
  }
  if (op === "secrets.delete") {
    secrets.delete(body.key);
    return ok({});
  }
  return refuse();
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const url = "http://127.0.0.1:" + api.address().port;
const env = {
  PATH: process.env.PATH,
  HOME: root,
  KITPASS_CONFIG_DIR: root,
  KITPASS_URL: url,
  KITPASS_TEST_KEYS: root,
  KITSHN_SERVER: url,
  KITSHN_CLOUDFLARED: join(root, "no-browser"),
  KITSHN_TOKEN: "sample:synthetic",
  KITPASS_CARD: "site",
  KITPASS_SHARES: "shared",
};
async function command(cmd, args, vars, input = [], fail = false) {
  const p = spawn(cmd, args, {
    env: vars,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 90000,
  });
  let out = "",
    err = "";
  p.stdout.on("data", (s) => (out += s));
  p.stderr.on("data", (s) => (err += s));
  p.stdin.end(input.join("\n") + "\n");
  const [exit] = await once(p, "close");
  assert(
    !err.includes("fixture-error-that-must-stay-private") &&
      !err.includes("synthetic-login-value"),
  );
  assert.equal(exit, fail ? 1 : 0, err);
  return fail ? err : out.trim();
}
const cli = (args, input, fail) => command(binary, args, env, input, fail);
try {
  if (managed) {
    delete env.KITPASS_URL;
    delete env.KITPASS_CARD;
    delete env.KITPASS_SHARES;
    const expected = [
      "Personal / Build tools  APPROVAL  Ask",
      "Personal / Build tools  DIRECT  Copy",
      "Personal / Build tools  LOCKED  View only",
      "Personal / Build tools  PROOF  Passkey",
      "Personal / Design  —  View only",
      "Personal / Release  ONE  Ask",
    ].join("\n");
    assert.equal(await cli(["secrets"]), expected);
    assert.deepEqual(
      calls.map((c) => c.op),
      ["state.read", "deploy.context"],
    );
    calls.length = 0;
    assert.equal(
      await cli(["home"]),
      "Member · person · vault.example.invalid\nPersonal / Shared logins  Login vault  Available\n" +
        expected,
    );
    assert.deepEqual(
      calls.map((c) => c.op),
      ["state.read", "deploy.context"],
    );
    state.members[0].verifier = "machine";
    assert.match(await cli(["home", "--passkey"], [], true), /personal Kitshn/);
    state.members[0].verifier = "person";
    store.grants[0].needsPasskey = true;
    assert.match(await cli(["home"]), /Login vault  Passkey/);
    store.grants[0].needsPasskey = false;
    assert.match(
      await cli(["secret", "tools", "LOCKED"], [], true),
      /View only/,
    );
    assert.match(await cli(["secret", "tools", "PROOF"], [], true), /passkey/);
    assert.equal(
      await cli(["wire-request", "tools", "LOCKED"]),
      'Please grant Kitshn Member member an approval Wire at control level for secrets.read.LOCKED only on "Personal / Build tools".',
    );
    assert.match(await cli(["wire-request", "hidden"]), /secrets.list only/);
    for (const key of [
      "PLAIN",
      "KITPASS_RESTORE",
      "KITPASS_BACKUP_X",
      "UNKNOWN",
    ])
      await cli(["secret", "tools", key], [], true);
    await cli(["secret", "hidden", "HIDDEN_NAME"], [], true);
    assert(!calls.some((c) => c.op === "secrets.read"));
    assert.equal(
      await cli(["secret", "Personal / Build tools", "DIRECT"]),
      "synthetic-login-value",
    );
    assert.match(
      await cli(["secret", "tools", "APPROVAL"], [], true),
      /Waiting for Kitshn approval/,
    );
    approved = true;
    assert.equal(
      await cli(["secret", "tools", "APPROVAL"]),
      "synthetic-login-value",
    );
    assert(!approved);
    assert.equal(calls.filter((c) => c.op === "secrets.read").length, 3);
    assert.equal(
      await cli(["secret", "tools", "PROOF", "--passkey"]),
      "synthetic-login-value",
    );
    assert(calls.slice(-3).every((c) => c.path.startsWith("/op/passkey/")));
    calls.length = 0;
    state.pauseMode = "pause";
    assert.match(await cli(["secrets"], [], true), /paused/);
    state.pauseMode = "off";
    const narrow = { ...toolsCard, id: "narrow", name: "Narrow", grants: [] };
    state.cards.push(narrow);
    for (const pattern of ["secrets.list", "secrets.read.*", "secrets.*"]) {
      narrow.grants = [makeGrant([pattern])];
      assert.match(
        await cli(["secrets"]),
        new RegExp(
          "Personal / Narrow  LIMITED  " +
            (pattern === "secrets.list" ? "View only" : "Copy"),
        ),
      );
      assert.equal(calls.at(-1).op, "secrets.list");
      narrow.grants = [makeGrant([pattern], { needsPasskey: true })];
      assert.match(await cli(["secrets"]), /Personal \/ Narrow  —  Passkey/);
      assert.equal(calls.at(-1).op, "deploy.context");
    }
    narrow.grants = [makeGrant(["secrets.list", "values.read.HIDDEN"])];
    await cli(["secrets"]);
    assert.equal(calls.at(-1).op, "deploy.context");
    state.cards.pop();
    state.members.push({ kind: "set", id: "empty", memberIds: [] });
    toolsCard.grants.push(
      makeGrant(["secrets.read.LOCKED"], { asks: "empty" }),
    );
    assert.equal(await cli(["secrets"]), expected);
    toolsCard.grants.pop();
    state.members.pop();
    assert.equal(await cli(["vaults"]), "shared  Personal  Shared logins");
    await cli(["connect"], ["2"], true);
    const picker = async (input) =>
      JSON.parse(await cli(["--desktop"], [JSON.stringify(input)]));
    const { vaults: options } = await picker({
      action: "vaults",
      strong: false,
    });
    assert.equal(options.length, 1);
    const owner = state.rooms[0].wires[0];
    const top = {
      id: "kitshn",
      name: "Kitshn",
      wires: [{ ...owner, id: "top" }],
    };
    state.rooms.push(top);
    const choices = async () => (await picker({ action: "rooms" })).rooms;
    assert.deepEqual(
      (await choices()).map((r) => r.name),
      ["Personal"],
    );
    top.wires[0].ops = ["card.move"];
    assert.deepEqual(await choices(), []);
    const team = { id: "team", kind: "set", memberIds: ["everyone"] };
    state.members.push(team);
    top.wires[0] = { ...owner, who: "team", whoName: "Team" };
    assert.deepEqual(await choices(), []);
    state.rooms[0].wires = [];
    team.memberIds = ["identity"];
    const concealed = await choices();
    assert.equal(concealed.length, 1);
    assert.equal(concealed[0].hidden, true);
    state.members.push({
      id: "identity",
      kind: "identity",
      memberIds: ["member"],
    });
    assert.equal((await choices())[0].hidden, false);
    assert.match(
      (
        await picker({
          action: "create-vault",
          choice: concealed[0].choice,
          id: "Fresh",
        })
      ).error,
      /changed/,
    );
    state.members.splice(-2);
    state.rooms.pop();
    state.rooms[0].wires = [owner];
    const { rooms } = await picker({ action: "rooms" });
    const create = {
      action: "create-vault",
      choice: rooms[0].choice,
      id: "Fresh",
    };
    state.rooms[0].wires[0].who = "everyone";
    assert.match((await picker(create)).error, /access changed/);
    state.rooms[0].wires[0].who = "member";
    assert.match((await picker({ ...create, id: "  " })).error, /name/);
    const created = await picker(create);
    assert.equal(created.created, "Fresh");
    assert.equal((await picker({ action: "status" })).choose, true);
    assert.match((await picker(create)).error, /already exists/);
    assert.equal(calls.filter((c) => c.op === "card.create").length, 1);
    assert.equal(state.cards.pop().id, "fresh");
    store.publicView = true;
    assert.deepEqual(
      (await picker({ action: "vaults", strong: false })).vaults,
      [],
    );
    assert.match(
      (
        await picker({
          action: "connect",
          strong: false,
          choice: options[0].choice,
        })
      ).error,
      /changed/,
    );
    store.publicView = false;
    await cli(["connect"], ["1"]);
    assert.equal(await cli(["list"]), "");
    assert(
      calls.length && calls.every((c) => !c.path.startsWith("/op/passkey/")),
    );
    calls.length = 0;
    const elevated = await picker({
      action: "unlock",
      route: "Kitshn vault · shared",
      strong: true,
    });
    assert.equal(elevated.passkey, true);
    assert(
      calls.length && calls.every((c) => c.path.startsWith("/op/passkey/")),
    );
    assert.equal(
      JSON.parse(readFileSync(join(root, "connection.json"), "utf8")).passkey,
      false,
    );
    await cli(["connect", "--passkey"], ["1"]);
    assert.deepEqual(
      JSON.parse(readFileSync(join(root, "connection.json"), "utf8")),
      { vault: "shared", passkey: true },
    );
    assert.equal(await cli(["list"]), "");
    assert(calls.every((c) => c.path.startsWith("/op/passkey/")));
    store.publicView = true;
    await cli(["list"], [], true);
    store.publicView = false;
  } else {
    await command(
      "bun",
      [
        "build",
        "--compile",
        "--no-compile-autoload-dotenv",
        "--no-compile-autoload-bunfig",
        "tests/device-cli.ts",
        "--outfile",
        binary,
      ],
      process.env,
    );
    await cli(["init", join(root, "key")]);
  }
  const id = (
    await cli(
      ["add"],
      [
        "https://example.invalid",
        "Doc site",
        "sample",
        "synthetic-login-value",
        "private note",
      ],
    )
  )
    .split("\n")
    .at(-1);
  if (managed) {
    assert.equal(value, null);
    assert(secrets.has(id));
    assert.equal(secrets.size, 2);
    assert.equal(await cli(["get", id]), "synthetic-login-value");
    for (const capability of [
      "actions",
      "proxy",
      "data",
      "hooks",
      "expose",
      "workload",
      "place",
    ]) {
      store.capabilities[capability] = {};
      assert.match(await cli(["list"], [], true), /capabilities/);
      delete store.capabilities[capability];
    }
    for (const op of [
      "secrets.set",
      "secrets.delete",
      "card.set_capability",
      "secrets.read.KITPASS_PRIVATE_X",
      "secrets.read.KITPASS_BACKUP_X",
      "secrets.read.KITPASS_RESTORE",
      "secrets.read." + id,
    ]) {
      store.grants.push({
        ...store.grants[0],
        leafId: op.endsWith(id) ? "everyone" : "friend",
        ops: [op],
      });
      assert.match(await cli(["list"], [], true), /grants/);
      store.grants.pop();
    }
    const originalLogin = secrets.get(id);
    secrets.set(id, "broken");
    assert((await cli(["list"], [], true)).includes(id));
    secrets.set(id, originalLogin);
    store.grants.push({
      ...store.grants[0],
      leafId: "friend",
      wireId: "viaRoom",
      on: "room:Personal",
      ops: ["secrets.read." + id, "secrets.list"],
    });
    assert.match(await cli(["shares"]), /Manage in Kitshn/);
    store.grants.pop();
    previewOverride = true;
    assert.match(await cli(["list"], [], true), /preview/);
    previewOverride = false;
    store.capabilities.values_meta.config.keys = {
      [id]: { allowInPreviews: true },
    };
    assert.match(await cli(["list"], [], true), /previews/);
    delete store.capabilities.values_meta.config.keys;
    const desktop = async (input) =>
      JSON.parse(await cli(["--desktop"], [JSON.stringify(input)]));
    const session = await desktop({
      action: "unlock",
      route: "Kitshn vault · shared",
    });
    assert(session.managed && !session.code && !session.key);
    deny = true;
    for (const action of [
      "detail",
      "shared",
      "share",
      "copy-draft",
      "check-access",
    ])
      assert.equal(
        (
          await desktop({
            action,
            id,
            route: "Kitshn vault · shared",
            stamp: session.stamp,
          })
        ).lock,
        true,
      );
    deny = false;
  } else assert.equal(value.format, 2);
  assert(!JSON.stringify(value).includes("sample"));
  if (managed) {
    const executable = await command("/usr/bin/which", ["kitshn"], env);
    assert(executable.startsWith("/") && !executable.includes("'"));
    writeFileSync(
      join(root, "kitshn"),
      `#!/bin/sh
if [ "$1" = login ]; then
  if [ "$2" != --passkey ]; then echo ok > "$HOME/demo-session";exit 0;fi
  echo private-output
  echo "kitshn: confirm your passkey in a browser (desktop or phone):" >&2
  echo "  code: DEMO-1234" >&2
  /bin/sleep 1
  /bin/rm -f "$HOME/proof-expired"
  echo ok > "$HOME/demo-session"
  exit 0
fi
if [ "$KITPASS_TEST_MANAGED" = 1 ] && [ ! -f "$HOME/demo-session" ]; then
  echo "not signed in to example.invalid" >&2
  exit 1
fi
if [ "$5" = --passkey ] && [ -f "$HOME/proof-expired" ]; then
  echo "kitshn login --passkey" >&2
  exit 1
fi
exec '${executable}' "$@"
`,
      { mode: 0o700 },
    );
    env.PATH = root + ":" + env.PATH;
  }
  if (process.env.KITPASS_NATIVE)
    await command(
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
        ...env,
        KITPASS_TEST_CLI: binary,
        KITPASS_TEST_SHARE: "1",
        ...(managed
          ? {
              KITPASS_TEST_MANAGED: "1",
              KITPASS_PASSKEY: "1",
              KITPASS_CONFIG_DIR: join(root, "desktop"),
            }
          : {}),
        KITPASS_SHOTS: process.env.KITPASS_SHOTS,
        CARGO_HOME: process.env.HOME + "/.cargo",
        RUSTUP_HOME: process.env.HOME + "/.rustup",
        TMPDIR: process.env.TMPDIR,
      },
    );
  state.pauseMode = "pause";
  await cli(["share", id], ["friend", "15m", "approver", "yes", "share"], true);
  assert.equal(secrets.size, managed ? 2 : process.env.KITPASS_NATIVE ? 1 : 0);
  state.pauseMode = "off";
  const grant = ["friend", "15m", "approver", "yes", "share"];
  for (const who of ["everyone", "unknown"])
    await cli(["share", id], [who, ...grant.slice(1)], true);
  assert.equal(store.wires.length, 0);
  assert.match(
    await cli(["share", id], ["friend", "15m", "friend", "yes", "share"], true),
    /already read/,
  );
  const result = JSON.parse(await cli(["share", id], grant));
  if (managed) {
    assert.equal(result.key, id);
    assert.equal(secrets.size, 2);
    await cli(["remove", id], ["delete"], true);
    assert.match(
      await cli(
        ["edit", id],
        ["https://new.example.invalid", "", "", "", ""],
        true,
      ),
      /Revoke/,
    );
  }
  const wire = store.wires[0];
  state.viewer.memberId = "friend";
  store.grants.push({ ...wire, leafId: "friend", wireId: wire.id });
  if (managed) assert.match(await cli(["list"], [], true), /kitpass shares/);
  const limited = JSON.parse(await cli(["shares"]));
  assert.deepEqual(
    limited.entries.map((e) => e.key),
    [result.key],
  );
  assert.match(limited.entries[0].state, /approval/);
  assert.match(await cli(["shared", result.key], [], true), /approval/);
  store.grants.pop();
  state.viewer.memberId = "member";
  store.capabilities.values_meta.config.keys = {
    [result.key]: {
      description: "Sample account",
      testAction: "sample_check",
      expiresAt: now + 3600000,
    },
  };
  state.myAsks = [
    {
      id: "fixture",
      cardId: "shared",
      callerName: "member",
      approverName: "approver",
      expiresAt: now + 5000,
      op: "secrets.read",
    },
  ];
  assert.equal(JSON.parse(await cli(["request", "fixture"])).state, "pending");
  assert.match(await cli(["test", result.key], ["test"]), /started/);
  assert.match(await cli(["shares"]), /Expires soon/);
  assert.equal(wire.who, "friend");
  assert.equal(wire.asks, "approver");
  assert.equal(wire.needsPasskey, true);
  assert.equal(wire.level, "control");
  assert.deepEqual(wire.ops, ["secrets.read." + result.key]);
  assert(
    wire.endsAt > Date.now() + 890000 && wire.endsAt <= Date.now() + 900000,
  );
  assert.deepEqual(Object.keys(JSON.parse(secrets.get(result.key))).sort(), [
    "name",
    "origin",
    "password",
    "username",
  ]);
  assert.equal(await cli(["shared", result.key]), "synthetic-login-value");
  assert(!(await cli(["shares"])).includes("synthetic-login-value"));
  if (["darwin", "linux"].includes(process.platform)) {
    const id = "a".repeat(32);
    let registered = id;
    await cli(["chrome", id]);
    const host = async (input, extension = id) => {
      const frame = Buffer.from(JSON.stringify(input)),
        size = Buffer.alloc(4);
      size.writeUInt32LE(frame.length);
      const proc = spawn(binary, ["chrome-extension://" + extension + "/"], {
        env,
      });
      const buffers = [];
      proc.stdout.on("data", (data) => buffers.push(data));
      proc.stdin.end(Buffer.concat([size, frame]));
      const [status] = await once(proc, "close");
      if (extension !== registered) {
        assert.equal(status, 1);
        assert.equal(buffers.length, 0);
        return;
      }
      assert.equal(status, 0);
      const data = Buffer.concat(buffers);
      assert.equal(data.readUInt32LE(), data.length - 4);
      return JSON.parse(data.subarray(4).toString());
    };
    if (managed) {
      env.KITPASS_CONFIG_DIR = join(root, "no-vault");
      await cli(["chrome", id, "--secrets"]);
      assert.deepEqual(await host({ action: "vault.status" }), {
        secrets: true,
        passkey: false,
      });
      const discover = await host({ action: "vault.home" });
      assert.equal(discover.home.vaults.length, 0);
      assert(discover.home.catalog.entries.some((e) => e.key === "APPROVAL"));
      assert((await host({ action: "vault.open" })).error);
      assert.equal(
        (await host({ action: "vault.account", strong: true })).account.strong,
        true,
      );
      assert.equal(calls.at(-1).path, "/op/passkey/state.read");
      const solo = await host({ action: "vault.catalog", strong: true });
      assert(solo.catalog.entries.some((row) => row.key === "APPROVAL"));
      deny = true;
      const upgrade = await host({ action: "vault.catalog", strong: true });
      assert.equal(upgrade.lock, false);
      assert.match(upgrade.error, /passkey session/);
      assert(
        (
          await host({
            action: "vault.catalog",
            strong: true,
            scope: solo.catalog.scope,
          })
        ).lock,
      );
      deny = false;
      env.KITPASS_CONFIG_DIR = root;
      assert.match(
        (await host({ action: "vault.catalog" })).error,
        /Link this extension again/,
      );
      await cli(["chrome", id]);
      const before = calls.length;
      const linked = await host({ action: "vault.home" });
      assert.equal(linked.home.vaults.length, 1);
      assert.equal(linked.home.vaults[0].protected, true);
      assert.equal(linked.home.catalog, undefined);
      state.viewer.memberId = "friend";
      assert.match(
        (await host({ action: "vault.open", viewer: linked.home.viewer }))
          .error,
        /account changed/,
      );
      state.viewer.memberId = "member";
      assert.deepEqual(
        calls.slice(before).map((c) => c.op),
        ["state.read", "state.read"],
      );
    }
    const stamp = managed
      ? (await host({ action: "vault.open" })).stamp
      : undefined;
    if (managed) {
      assert.match(
        (await host({ action: "vault.catalog" })).error,
        /--secrets/,
      );
      await cli(["chrome", id, "--secrets"]);
      const { catalog } = await host({ action: "vault.catalog" });
      assert(catalog.entries.some((e) => e.key === "APPROVAL"));
      const request = {
        action: "vault.secret",
        cardId: "tools",
        secretKey: "DIRECT",
        access: "Copy",
      };
      assert((await host(request)).lock);
      request.scope = catalog.scope;
      assert.equal((await host(request)).copy, "synthetic-login-value");
      const timedRequest = { ...request, secretKey: "APPROVAL", access: "Ask" };
      toolsCard.grants.push(
        makeGrant(["secrets.read.APPROVAL"], { endsAt: Date.now() + 60000 }),
      );
      approved = true;
      assert.equal((await host(timedRequest)).copy, "synthetic-login-value");
      assert(!approved);
      toolsCard.grants.pop();
      assert((await host({ ...timedRequest, access: "Copy" })).lock);
      state.zone = "new.example.invalid";
      assert((await host(request)).lock);
      state.zone = "vault.example.invalid";
      state.viewer.memberId = "friend";
      assert((await host(request)).lock);
      state.viewer.memberId = "member";
      assert((await host({ ...request, secretKey: "LOCKED" })).lock);
      await cli(["chrome", id]);
      state.zone = "another.example.invalid";
      assert((await host({ action: "list", stamp })).lock);
      state.zone = "vault.example.invalid";
      assert((await host({ action: "list" })).lock);
      assert((await host({ action: "read", key: result.key })).lock);
      state.pauseMode = "pause";
      assert((await host({ action: "read", key: result.key, stamp })).lock);
      state.pauseMode = "off";
    }
    assert(
      (await host({ action: "list", stamp })).entries.some(
        (e) => e.key === result.key,
      ),
    );
    assert.equal(
      (await host({ action: "read", key: result.key, stamp })).item.password,
      "synthetic-login-value",
    );
    assert(
      (await host({ action: "read", key: "SOMETHING_ELSE", stamp })).error,
    );
    await host({ action: "list" }, "b".repeat(32));
    if (managed) {
      // Large passwords keep the list small while the encrypted file exceeds Chrome's reply cap.
      const bigKeys = Array.from(
        { length: 40 },
        (_, i) => "KITPASS_" + String(i).padStart(32, "0"),
      );
      for (const [i, key] of bigKeys.entries())
        secrets.set(
          key,
          JSON.stringify({
            name: "Synthetic",
            origin: "https://example.invalid",
            username: "bulk" + i,
            password: Buffer.from(
              crypto.getRandomValues(new Uint8Array(22000)),
            ).toString("base64"),
          }),
        );
      const large = await host({ action: "vault.open" });
      assert.equal(large.items.length, 41);
      assert.match(
        (await host({ action: "vault.backup", stamp: large.stamp })).error,
        /1 MiB/,
      );
      assert(![...secrets.keys()].some((k) => k.startsWith("KITPASS_BACKUP_")));
      for (const key of bigKeys) secrets.delete(key);
      await cli(["connect", "another", "--passkey"]);
      assert.match(
        (await host({ action: "vault.open" })).error,
        /Link this extension again/,
      );
      await cli(["connect", "shared", "--passkey"]);
      state.viewer.memberId = "friend";
      store.grants.push({ ...wire, leafId: "friend", wireId: wire.id });
      const restricted = await host({ action: "vault.open" });
      assert.equal(restricted.owner, false);
      assert.deepEqual(restricted.items, []);
      assert(
        (
          await host({
            action: "vault.delete",
            stamp: restricted.stamp,
            key: id,
          })
        ).error,
      );
      store.grants.pop();
      state.viewer.memberId = "member";
    }
    if (process.env.KITPASS_CHROME) {
      const ext = join(process.cwd(), "dist", "extension");
      const profile = join(root, "chromium");
      const ctx = await chromium.launchPersistentContext(profile, {
        headless: true,
        channel: "chromium",
        env: {
          ...env,
          CFFIXED_USER_HOME: root,
          XDG_CONFIG_HOME: join(root, ".config"),
          TMPDIR: root,
        },
        args: [
          "--disable-extensions-except=" + ext,
          "--load-extension=" + ext,
          "--disable-background-networking",
          "--enable-unsafe-extension-debugging",
        ],
      });
      try {
        const worker =
          ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
        const extensionId = new URL(worker.url()).host;
        if (managed) {
          const welcome = await ctx.newPage();
          await welcome.setViewportSize({ width: 390, height: 580 });
          await welcome.goto(
            "chrome-extension://" + extensionId + "/index.html?full",
          );
          await welcome.getByText("Copy link ID").waitFor({ timeout: 6000 });
          assert.equal(await welcome.locator("code").innerText(), extensionId);
          assert(
            await welcome.evaluate(
              () => document.body.scrollWidth <= innerWidth,
            ),
          );
          if (process.env.KITPASS_SHOTS)
            await welcome.screenshot({
              path: join(process.env.KITPASS_SHOTS, "chrome-link.png"),
              fullPage: true,
            });
          await welcome.close();
          const link = JSON.parse(
            await cli(
              ["--desktop"],
              [
                JSON.stringify({
                  action: "chrome-link",
                  id: extensionId,
                  strong: true,
                }),
              ],
            ),
          );
          assert(
            link.chrome.current &&
              link.chrome.secrets &&
              link.chrome.extension === extensionId,
          );
        } else await cli(["chrome", extensionId]);
        registered = extensionId;
        const manifest = "com.kitshn.kitpass.json";
        const source = join(
          root,
          process.platform === "darwin"
            ? "Library/Application Support/Google/Chrome"
            : ".config/google-chrome",
          "NativeMessagingHosts",
          manifest,
        );
        for (const base of [
          profile,
          join(
            root,
            process.platform === "darwin"
              ? "Library/Application Support/Chromium"
              : ".config/chromium",
          ),
        ]) {
          const dir = join(base, "NativeMessagingHosts");
          mkdirSync(dir, { recursive: true });
          copyFileSync(source, join(dir, manifest));
        }
        const listed = await worker.evaluate(
          async (stamp) =>
            chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
              action: "list",
              stamp,
            }),
          stamp,
        );
        assert(
          listed.entries?.some((e) => e.key === result.key),
          listed.error,
        );
        const ok = await worker.evaluate(
          async ({ key, stamp }) =>
            (
              await chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
                action: "read",
                key,
                stamp,
              })
            ).item?.origin === "https://example.invalid",
          { key: result.key, stamp },
        );
        assert(ok);
        if (managed) {
          const full = await ctx.newPage();
          full.setDefaultTimeout(15000);
          const wait = (text) =>
            full.getByText(text, { exact: false }).first().waitFor();
          const click = (name) =>
            full.getByRole("button", { name, exact: true }).first().click();
          const shot = async (name) => {
            if (process.env.KITPASS_SHOTS)
              await full.screenshot({
                path: join(process.env.KITPASS_SHOTS, name + ".png"),
              });
          };
          const launch = calls.length;
          writeFileSync(join(root, "proof-expired"), "");
          await full.goto(
            "chrome-extension://" + extensionId + "/index.html?full",
          );
          await wait("APPROVAL");
          assert.deepEqual(
            calls.slice(launch).map((c) => c.op),
            ["state.read", "deploy.context"],
          );
          assert.equal(await full.getByText("Sign in with Kitshn").count(), 0);
          await shot("managed-gate");
          await click("Use passkey");
          await click("Confirm with passkey");
          await wait("DEMO-1234");
          await wait("member@example.invalid");
          await shot("chrome-passkey");
          await click("Cancel sign-in");
          await wait("APPROVAL");
          await click("Use passkey");
          await click("Confirm with passkey");
          await wait("DEMO-1234");
          await wait("Open vault");
          assert(
            !(await full.locator("body").innerText()).includes(
              "private-output",
            ),
          );
          await full.evaluate(() =>
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: {
                writeText: async (s) => {
                  window.copiedRequest = s.includes("secrets.read.LOCKED");
                  window.copiedValue = s === "synthetic-login-value";
                },
              },
            }),
          );
          const catalogStart = calls.length;
          await click("Refresh secrets");
          await wait("APPROVAL");
          assert.deepEqual(
            calls.slice(catalogStart).map((c) => c.op),
            ["state.read", "deploy.context"],
          );
          await shot("catalog");
          await full.setViewportSize({ width: 390, height: 580 });
          await shot("catalog-small");
          assert(
            await full.evaluate(() => document.body.scrollWidth <= innerWidth),
          );
          await full.setViewportSize({ width: 1280, height: 800 });
          const filter = full.getByRole("searchbox");
          await filter.fill("LOCKED");
          assert.equal(await full.locator(".secret-row").count(), 1);
          await click("Copy request");
          await wait("Request copied");
          assert(await full.evaluate(() => window.copiedRequest));
          assert(
            !calls.slice(catalogStart).some((c) => c.op === "secrets.read"),
          );
          await filter.fill("APPROVAL");
          await click("Request & copy");
          await wait("Waiting for Kitshn approval");
          await shot("catalog-ask");
          approved = true;
          await click("Request & copy");
          await wait("Secret copied to clipboard");
          assert(await full.evaluate(() => window.copiedValue));
          assert(!approved);
          assert.equal(
            calls.slice(catalogStart).filter((c) => c.op === "secrets.read")
              .length,
            2,
          );
          assert(
            !(await full.locator("body").innerText()).includes(
              "synthetic-login-value",
            ),
          );
          state.pauseMode = "pause";
          await click("Refresh secrets");
          await wait("Kitshn is paused");
          assert.equal(await full.locator(".secret-row").count(), 0);
          state.pauseMode = "off";
          await click("Try again");
          await click("Use passkey");
          await wait("Doc site");
          assert.equal(await full.locator("input[type=password]").count(), 0);
          const nativeView = await host({ action: "vault.open" }, extensionId);
          assert(
            nativeView.owner &&
              nativeView.items.length === 1 &&
              !("password" in nativeView.items[0]),
          );
          assert(!JSON.stringify(nativeView).includes("synthetic-login-value"));
          const focus = calls.length;
          assert.equal(
            (
              await host(
                { action: "vault.check-access", scope: nativeView.scope },
                extensionId,
              )
            ).access,
            true,
          );
          state.members[0].externalId = "different@example.invalid";
          assert.equal(
            (
              await host(
                { action: "vault.check-access", scope: nativeView.scope },
                extensionId,
              )
            ).lock,
            true,
          );
          assert.match(
            (
              await host(
                { action: "vault.open", scope: nativeView.scope },
                extensionId,
              )
            ).error,
            /access changed/,
          );
          state.members[0].externalId = "member@example.invalid";
          assert.deepEqual(
            calls.slice(focus).map((c) => c.op),
            ["state.read", "state.read", "state.read"],
          );
          await shot("managed-logins");
          await click("Security");
          await wait("Kitshn protects backup keys");
          await shot("managed-security");
          const downloading = full.waitForEvent("download");
          await click("Encrypted backup");
          const backupFile = await (await downloading).path();
          const encrypted = readFileSync(backupFile, "utf8");
          assert(!encrypted.includes("synthetic-login-value"));
          const backupKey =
            "KITPASS_BACKUP_" + JSON.parse(encrypted).id.toUpperCase();
          assert(secrets.has(backupKey));
          secrets.delete(backupKey);
          await click("Import");
          const csv = join(root, "logins.csv");
          writeFileSync(
            csv,
            [
              "name,url,username,password,note",
              "Test login," + url + ",person,fixture-value,",
              "Duplicate," + url + ",person,ignored,",
              "Bad,file:///bad,user,ignored,",
            ].join("\n"),
          );
          await full.locator("input[type=file]").setInputFiles(csv);
          await wait("1 new · 0 changed");
          await click("Confirm import");
          await wait("Test login");
          const stale = await host(
            {
              action: "vault.detail",
              key: result.key,
              stamp: nativeView.stamp,
            },
            extensionId,
          );
          assert(stale.error && stale.lock && !stale.item);
          const page = await ctx.newPage();
          await page.route(url + "/login", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: '<form method="post"><input autocomplete="username"><input type="password"></form>',
            }),
          );
          await page.goto(url + "/login");
          await page.bringToFront();
          const browserSession = await ctx.browser().newBrowserCDPSession();
          const { targetInfos } = await browserSession.send(
            "Target.getTargets",
            { filter: [{ type: "tab" }, { exclude: true }] },
          );
          const targetInfo = targetInfos.find((t) => t.url === page.url());
          assert(targetInfo);
          await browserSession.send("Extensions.triggerAction", {
            id: extensionId,
            targetId: targetInfo.targetId,
          });
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector(".shell"),
          );
          await full.evaluate(() =>
            [
              ...chrome.extension
                .getViews({ type: "popup" })[0]
                .document.querySelectorAll("button"),
            ]
              .find((b) => b.textContent === "Fill")
              .click(),
          );
          await page.waitForFunction(
            () =>
              document.querySelector("input[type=password]").value ===
              "fixture-value",
          );
          await full.evaluate(() =>
            chrome.extension.getViews({ type: "popup" })[0].close(),
          );
          await page.close();
          await full.bringToFront();
          await full.locator("input[type=search]").fill("Test login");
          await click("Edit");
          await wait("Edit login");
          await full.locator("input[type=password]").fill("changed-value");
          await click("Update login");
          await wait("Vault updated");
          const newId = (await cli(["search"], ["Test login"])).split(" ")[0];
          assert((await cli(["get", newId])) === "changed-value");
          await full.locator("input[type=search]").fill("Test login");
          await click("Edit");
          await wait("Edit login");
          await full.locator("input[type=password]").fill("partial-update");
          await full.locator("textarea").fill("disposable");
          stopPrivate = true;
          await click("Update login");
          await wait("Save unconfirmed. 1 of 2 operations returned.");
          await shot("managed-partial");
          stopPrivate = false;
          await click("Unlock Kitpass");
          await click("Use passkey");
          await wait("Test login");
          await full.locator("input[type=search]").fill("Test login");
          await click("Edit");
          await click("Delete");
          await click("Confirm delete");
          await wait("Vault updated");
          await click("Lock vault");
          await wait("Unlock Kitpass");
          const lockedAt = calls.length;
          await full.reload();
          await wait("Unlock Kitpass");
          assert.equal(calls.length, lockedAt);
          assert(
            !(await worker.evaluate(
              async () =>
                !!(await chrome.storage.session.get("session")).session,
            )),
          );
          await click("Unlock Kitpass");
          await click("Use passkey");
          await wait("Doc site");
          deny = true;
          await click("Edit");
          await wait("Access or vault changed");
          await wait("Unlock Kitpass");
          assert.equal(await full.getByText("private note").count(), 0);
          assert(
            !(await worker.evaluate(
              async () =>
                !!(await chrome.storage.session.get("session")).session,
            )),
          );
          deny = false;
          state.viewer.memberId = "friend";
          store.grants.push({ ...wire, leafId: "friend", wireId: wire.id });
          await click("Unlock Kitpass");
          await click("Use passkey");
          await wait("Check Kitshn access");
          await click("Check Kitshn access");
          await wait("One approval");
          await shot("managed-once");
          await full.evaluate(() =>
            Object.defineProperty(navigator, "clipboard", {
              value: {
                writeText: async (s) => {
                  window.testCopy = s === "synthetic-login-value";
                },
              },
            }),
          );
          const before = calls.filter((c) => c.op === "secrets.read").length;
          onceRead = true;
          await click("Copy password");
          await wait("Copied to clipboard");
          assert(await full.evaluate(() => window.testCopy));
          assert.equal(
            calls.filter((c) => c.op === "secrets.read").length,
            before + 1,
          );
          assert(!onceRead);
          store.grants.pop();
          state.viewer.memberId = "member";
          console.log(
            "Chrome managed unlock, filtered metadata, import, popup fill, edit, deletion and lock passed",
          );
        }
        console.log("Chromium native messaging passed");
      } finally {
        await ctx.close();
      }
    }
  }
  if (managed) {
    await cli(["edit", id], ["", "", "", "updated-value", ""]);
    assert((await cli(["shared", result.key])) === "updated-value");
    await cli(["favorite", id]);
    assert.match(await cli(["list"]), /★/);
  } else {
    now = wire.endsAt;
    await cli(["shared", result.key], [], true);
  }
  await cli(["revoke", "unrelated"], [], true);
  await cli(["revoke", result.wireId]);
  assert.equal(store.wires.length, 0);
  if (!managed) await cli(["unshare", result.key], ["delete"]);
  else await cli(["unshare", result.key], ["delete"], true);
  stopWire = true;
  assert.match(await cli(["share", id], grant, true), /Share incomplete/);
  assert.equal(store.wires.length, 0);
  assert.match(await cli(["list"]), /Doc site/);
  if (managed) {
    assert.equal(secrets.size, 2);
    const saved = join(root, "managed.kitpass");
    await cli(["backup", saved]);
    const data = readFileSync(saved, "utf8");
    assert(!data.includes("updated-value") && !data.includes("private note"));
    await cli(["restore", saved], [], true);
    const startDelete = calls.length;
    await cli(["remove", id], ["delete"]);
    assert.deepEqual(
      calls
        .slice(startDelete)
        .filter((c) => c.op === "secrets.delete")
        .map((c) => c.key),
      ["KITPASS_PRIVATE_" + id.slice(8), id],
    );
    const key = [...secrets.keys()].find((k) =>
      k.startsWith("KITPASS_BACKUP_"),
    );
    assert(key);
    const original = secrets.get(key);
    secrets.delete(key);
    await cli(["restore", saved], [], true);
    secrets.set(key, original);
    stopPrivate = true;
    assert.match(await cli(["restore", saved], [], true), /Save unconfirmed/);
    assert(secrets.has("KITPASS_RESTORE"));
    stopPrivate = false;
    const partial = [...secrets.keys()].find((k) =>
      /^KITPASS_[A-F0-9]{32}$/.test(k),
    );
    assert(partial && partial !== id);
    const login = secrets.get(partial);
    secrets.set(
      partial,
      JSON.stringify({ ...JSON.parse(login), name: "Changed during restore" }),
    );
    assert.match(await cli(["restore", saved], [], true), /vault changed/);
    secrets.set(partial, login);
    await cli(["restore", saved]);
    assert(!secrets.has("KITPASS_RESTORE"));
    assert.deepEqual(
      JSON.parse(secrets.get("KITPASS_PRIVATE_" + partial.slice(8))),
      { note: "private note", favorite: true },
    );
    const newId = (await cli(["search"], ["Doc site"])).split(" ")[0];
    assert(newId !== id && (await cli(["get", newId])) === "updated-value");
    assert(
      calls.every(
        (c) =>
          ["state.read", "deploy.context"].includes(c.op) ||
          c.path.startsWith("/op/passkey/"),
      ),
    );
    assert(!calls.some((c) => c.op.startsWith("site.")));
    secrets.set("KITPASS_RESTORE", "broken marker");
    await cli(["favorite", newId], [], true);
    await cli(["stop-restore"]);
    assert(!secrets.has("KITPASS_RESTORE") && secrets.has(newId));
    console.log(
      "Managed backup, fresh IDs, no site KV or recovery file, live Wire and passkey checks passed",
    );
  }
  env.KITPASS_PASSKEY = "1";
  await cli(["list"]);
  assert.equal(
    calls.at(-1).path,
    managed ? "/op/passkey/secrets.inject" : "/op/passkey/site.kv_get",
  );
  deny = true;
  await cli(["list"], [], true);
  deny = false;
  ask = true;
  assert.match(await cli(["list"], [], true), /approval/);
  console.log(
    "Kitshn CLI with isolated op endpoint passed. Card, timed Wire, passkey route, refusal, Ask, expiry, partial failure and revoke.",
  );
} finally {
  api.close();
  rmSync(root, { recursive: true, force: true });
}
