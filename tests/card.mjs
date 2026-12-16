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
  secrets = new Map(),
  values = new Map();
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
    makeGrant(["secrets.list", "secrets.read.DIRECT", "values.read.PLAIN"], {
      on: "room:room",
    }),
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
let approved = false,
  refuseNarrow = false,
  emptyNarrow = false;
let delayDiscovery, delayOpen;
if (managed) state.cards.push(toolsCard, hidden, single);
const protectedTools = {
  ...toolsCard,
  grants: [makeGrant(null, { needsPasskey: true, on: "room:kitshn" })],
};
const mixedListing = {
  ...toolsCard,
  id: "narrow",
  name: "Narrow",
  grants: [
    makeGrant(["secrets.read.*", "values.read.*"]),
    makeGrant(["secrets.list"], { needsPasskey: true }),
  ],
};
const api = createServer(async (req, res) => {
  if (req.method !== "POST") return res.writeHead(404).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks));
  const op = req.url.split("/").at(-1);
  calls.push({ path: req.url, op, key: body.key, card: body.cardId });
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
  if (delayDiscovery && (op === "state.read" || op === "deploy.context")) {
    if (delayDiscovery.started && --delayDiscovery.remaining === 0)
      delayDiscovery.started.resolve();
    await delayDiscovery.promise;
  }
  if (op === "state.read") return ok(state);
  if (
    op === "deploy.context" &&
    state.cards.includes(protectedTools) &&
    !req.url.startsWith("/op/passkey/")
  )
    return ok({ stores: {} });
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
        shared: { secrets: [...secrets.keys()], values: [...values.keys()] },
        unseen: { secrets: ["INVISIBLE"], values: [] },
      },
    });
  if (op === "secrets.list" && body.cardId === "narrow")
    return refuseNarrow
      ? refuse()
      : ok({
          keys: emptyNarrow
            ? []
            : [
                { key: "LIMITED", secret: true },
                {
                  key: "PLAIN",
                  secret: false,
                  value: "demo-plain-must-not-appear",
                },
              ],
        });
  if (op === "values.read" && body.cardId === "narrow")
    return body.key === "PLAIN" ? ok({ value: "Sample" }) : refuse();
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
  if (op === "values.read" && body.cardId === "tools")
    return body.key === "PLAIN" ? ok({ value: "Demo City" }) : refuse();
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
  if (op === "values.read")
    return values.has(body.key)
      ? ok({ value: values.get(body.key) })
      : refuse();
  if (op === "values.set" || op === "values.delete") {
    assert.equal(body.preview, false);
    if (op === "values.set") values.set(body.key, body.value);
    else values.delete(body.key);
    return ok({});
  }
  if (op === "secrets.inject") {
    assert(
      managed && body.keys.length > 0 && body.keys.every((k) => secrets.has(k)),
    );
    const batch = Object.fromEntries(body.keys.map((k) => [k, secrets.get(k)]));
    if (delayOpen) {
      const pending = delayOpen;
      delayOpen = undefined;
      pending.started.resolve();
      await pending.promise;
    }
    return ok({
      values: batch,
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
if { [ "$KITPASS_TEST_MANAGED" = 1 ] || [ -f "$HOME/require-session" ]; } && [ ! -f "$HOME/demo-session" ]; then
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
    writeFileSync(join(root, "proof-expired"), "");
    delete env.KITPASS_URL;
    delete env.KITPASS_CARD;
    delete env.KITPASS_SHARES;
    const expected = [
      "Personal / Build tools  APPROVAL  Ask",
      "Personal / Build tools  DIRECT  Copy",
      "Personal / Build tools  LOCKED  View only",
      "Personal / Build tools  PROOF  Passkey",
      "Personal / Release  ONE  Ask",
    ].join("\n");
    assert.equal(await cli(["secrets"]), expected);
    assert.deepEqual(calls.map((c) => c.op).sort(), [
      "deploy.context",
      "state.read",
    ]);
    calls.length = 0;
    assert.equal(
      await cli(["home"]),
      "Member · person · vault.example.invalid\nPersonal / Shared logins  Login vault  Available\n" +
        [
          "Personal / Build tools  APPROVAL  secret  Ask",
          "Personal / Build tools  DIRECT  secret  Copy",
          "Personal / Build tools  LOCKED  secret  View only",
          "Personal / Build tools  PLAIN  value  Copy",
          "Personal / Build tools  PROOF  secret  Passkey",
          "Personal / Release  ONE  secret  Ask",
        ].join("\n"),
    );
    assert.deepEqual(calls.map((c) => c.op).sort(), [
      "deploy.context",
      "state.read",
    ]);
    assert.equal(await cli(["access"]), "Personal / Design  View only");
    assert.equal(await cli(["values"]), "Personal / Build tools  PLAIN  Copy");
    assert(
      !calls.some((c) => c.op === "values.read" || c.op === "secrets.read"),
    );
    assert.equal(await cli(["value", "Build tools", "PLAIN"]), "Demo City");
    await cli(["value", "Build tools", "DIRECT"], [], true);
    assert.equal(calls.filter((c) => c.op === "values.read").length, 1);
    assert.equal(
      await cli(["add-item", "value"], ["1", "HOME_CITY", "Test City"]),
      "Item saved.",
    );
    assert.equal(
      await cli(["value", "Shared logins", "HOME_CITY"]),
      "Test City",
    );
    await cli(["add-item", "value"], ["1", "HOME_CITY", "wrong"], true);
    await cli(["add-item", "secret"], ["1", "KITPASS_RESTORE", "wrong"], true);
    assert.equal(values.get("HOME_CITY"), "Test City");
    assert.equal(
      await cli(
        ["update-item", "Shared logins", "HOME_CITY"],
        ["River", "Valley"],
      ),
      "Item saved.",
    );
    assert.equal(values.get("HOME_CITY"), "River\nValley");
    await cli(["delete-item", "Shared logins", "HOME_CITY"], ["delete"]);
    assert.equal(values.size, 0);
    await cli(["add-item", "secret"], ["1", "CUSTOM", "demo-secret"]);
    assert.equal(secrets.get("CUSTOM"), "demo-secret");
    await cli(["delete-item", "Shared logins", "CUSTOM"], ["delete"]);
    assert.equal(secrets.size, 0);
    rmSync(join(root, "proof-expired"));
    state.members[0].verifier = "machine";
    assert.match(await cli(["home", "--passkey"], [], true), /personal Kitshn/);
    state.members[0].verifier = "person";
    store.grants[0].needsPasskey = true;
    const activeHome = await cli(["home"]);
    assert.match(activeHome, /vault.example.invalid · Passkey/);
    assert.match(activeHome, /Login vault  Available/);
    assert.match(activeHome, /PROOF  secret  Copy/);
    writeFileSync(join(root, "proof-expired"), "");
    assert.match(await cli(["home"]), /Login vault  Passkey/);
    for (const cmd of ["update-item", "delete-item"])
      assert.match(
        await cli([cmd, "Shared logins", "HOME_CITY"], [], true),
        /kitshn login --passkey/,
      );
    const originalCards = state.cards;
    assert.match(
      await cli(["update-item", "Build tools", "DIRECT"], [], true),
      /one private card/,
    );
    state.cards = [toolsCard, single];
    assert.match(
      await cli(["add-item", "value"], [], true),
      /No writable private cards/,
    );
    for (const cmd of ["update-item", "delete-item"])
      assert.match(
        await cli([cmd, "Release", "ONE"], [], true),
        /one private card/,
      );
    state.cards = [
      {
        ...store,
        grants: [
          makeGrant(["*"], { needsPasskey: false }),
          makeGrant(null, { needsPasskey: true }),
        ],
      },
    ];
    const checkHome = async () =>
      JSON.parse(await cli(["--desktop"], [JSON.stringify({ action: "home" })]))
        .home;
    const limited = await checkHome();
    assert(limited.unlock && !limited.vaults[0].owner);
    rmSync(join(root, "proof-expired"));
    const upgradedOwner = await checkHome();
    assert(
      upgradedOwner.account.strong &&
        upgradedOwner.vaults[0].owner &&
        upgradedOwner.catalog.destinations.length === 1,
    );
    state.cards[0].grants = [
      makeGrant(["actions.run"], { needsPasskey: true }),
    ];
    assert.equal((await checkHome()).unlock, false);
    state.cards = originalCards;
    writeFileSync(join(root, "proof-expired"), "");
    store.grants[0].needsPasskey = false;
    assert.match(
      await cli(["secret", "tools", "LOCKED"], [], true),
      /View only/,
    );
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
    rmSync(join(root, "proof-expired"));
    const reused = calls.length;
    assert.equal(
      await cli(["secret", "tools", "PROOF"]),
      "synthetic-login-value",
    );
    assert.deepEqual(
      calls.slice(reused + 2).map((c) => c.path),
      [
        "/op/passkey/state.read",
        "/op/passkey/deploy.context",
        "/op/passkey/secrets.read",
      ],
    );
    assert.equal(
      await cli(["secret", "tools", "PROOF", "--passkey"]),
      "synthetic-login-value",
    );
    assert(calls.slice(-3).every((c) => c.path.startsWith("/op/passkey/")));
    calls.length = 0;
    writeFileSync(join(root, "proof-expired"), "");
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
      assert.equal(await cli(["access"]), "Personal / Design  View only");
      assert.deepEqual(
        calls
          .slice(-2)
          .map((c) => c.op)
          .sort(),
        ["deploy.context", "state.read"],
      );
    }
    narrow.grants = [makeGrant(["secrets.list", "values.read.HIDDEN"])];
    await cli(["secrets"]);
    assert.deepEqual(
      calls
        .slice(-2)
        .map((c) => c.op)
        .sort(),
      ["deploy.context", "state.read"],
    );
    narrow.grants = [makeGrant(["secrets.read.*", "values.read.*"])];
    assert.match(await cli(["access"]), /Personal \/ Narrow  Load names/);
    assert.deepEqual(
      calls
        .slice(-2)
        .map((c) => c.op)
        .sort(),
      ["deploy.context", "state.read"],
    );
    assert.equal(
      await cli(["access", "Narrow"]),
      "LIMITED  secret  Copy\nPLAIN  value  Copy",
    );
    refuseNarrow = true;
    assert.match(
      await cli(["access", "Narrow"], [], true),
      /Could not list Narrow/,
    );
    refuseNarrow = false;
    const named = calls.length;
    assert.equal(await cli(["value", "Narrow", "PLAIN"]), "Sample");
    assert(!calls.slice(named).some((c) => c.op === "secrets.list"));
    for (const pair of [
      ["secrets.read.PLAIN", "values.read.PLAIN"],
      ["values.read.PLAIN", "secrets.read.PLAIN"],
    ]) {
      narrow.grants = [makeGrant(pair)];
      assert.doesNotMatch(await cli(["home"]), /Narrow  PLAIN/);
      assert.equal(await cli(["access", "Narrow"]), "PLAIN  value  Copy");
    }
    narrow.grants = [
      makeGrant(["secrets.read.LIMITED"]),
      makeGrant(["secrets.list"], { needsPasskey: true }),
    ];
    assert.equal(await cli(["access"]), "Personal / Design  View only");
    assert.match(await cli(["secrets"]), /Narrow  LIMITED  Copy/);
    narrow.grants = [makeGrant(["secrets.list", "secrets.read.STALE"])];
    emptyNarrow = true;
    assert.equal(await cli(["secrets"]), expected);
    emptyNarrow = false;
    narrow.grants = [makeGrant(["secrets.read.*"])];
    refuseNarrow = true;
    assert.equal(await cli(["secrets"]), expected);
    refuseNarrow = false;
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
    rmSync(join(root, "proof-expired"));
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
    const beforeRooms = calls.length;
    owner.needsPasskey = true;
    const priorCards = state.cards;
    state.cards = [];
    assert.deepEqual(await picker({ action: "rooms", strong: false }), {
      rooms: [],
      protectedRooms: true,
    });
    const protectedPicker = await picker({ action: "rooms", strong: true });
    assert.equal(protectedPicker.protectedRooms, false);
    assert.deepEqual(
      protectedPicker.rooms.map((r) => r.name),
      ["Personal"],
    );
    assert.deepEqual(
      calls.splice(beforeRooms).map((c) => c.path),
      ["/op/state.read", "/op/passkey/state.read"],
    );
    state.cards = priorCards;
    owner.needsPasskey = false;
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
    const beforePreview = calls.length;
    assert.match(await cli(["get", id], [], true), /preview/);
    assert.deepEqual(
      calls.slice(beforePreview).map((c) => c.op),
      ["state.read", "secrets.list"],
    );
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
  if (process.env.KITPASS_NATIVE) {
    const visual = (extra = {}) =>
      command(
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
          ...extra,
        },
      );
    if (managed && process.platform === "darwin") {
      const cards = state.cards;
      state.cards = [protectedTools];
      const start = calls.length;
      writeFileSync(join(root, "proof-expired"), "");
      await visual({
        KITPASS_PASSKEY: "0",
        KITPASS_TEST_CONFIRM: "1",
        KITPASS_CONFIG_DIR: join(root, "confirm"),
      });
      assert(
        calls
          .slice(start)
          .every((c) => ["state.read", "deploy.context"].includes(c.op)),
      );
      const narrowStart = calls.length;
      state.cards = [store, mixedListing];
      rmSync(join(root, "proof-expired"), { force: true });
      await visual({
        KITPASS_VAULT: store.id,
        KITPASS_PASSKEY: "0",
        KITPASS_TEST_NARROW: "1",
        KITPASS_CONFIG_DIR: join(root, "narrow"),
      });
      assert.deepEqual(
        calls
          .slice(narrowStart)
          .filter((c) => !["state.read", "deploy.context"].includes(c.op))
          .map((c) => [c.card, c.path]),
        [["narrow", "/op/passkey/secrets.list"]],
      );
      rmSync(join(root, "demo-session"));
      state.cards = cards;
    }
    await visual();
  }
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
  const first = limited.entries[0];
  assert.equal(first.reference, result.reference);
  assert.equal(
    first.label,
    "Shared logins · Ask approver · " + result.reference,
  );
  const second = "KITPASS_" + "1".repeat(32);
  const reads = calls.length;
  store.grants.push({
    ...wire,
    leafId: "friend",
    wireId: "another",
    on: "card:shared",
    name: "friend",
    ops: ["secrets.read." + second],
  });
  const both = JSON.parse(await cli(["shares"])).entries;
  assert.equal(both.length, 2);
  assert.notEqual(both[1].label, first.label);
  assert(!both[1].label.includes(second));
  const original = store.grants.splice(-2, 1)[0];
  const remaining = JSON.parse(await cli(["shares"])).entries;
  assert.deepEqual(
    remaining.map((e) => e.label),
    [both[1].label],
  );
  assert(calls.slice(reads).every((c) => c.op === "state.read"));
  store.grants.pop();
  store.grants.push(original);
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
    const linkStatus = async () =>
      JSON.parse(
        await cli(["--desktop"], [JSON.stringify({ action: "chrome-status" })]),
      ).chrome;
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
        values: false,
        passkey: false,
      });
      const protectedGrant = toolsCard.grants[3];
      toolsCard.grants[3] = makeGrant(
        ["values.read.HOME_CITY", "secrets.read.KITPASS_" + "A".repeat(32)],
        { needsPasskey: true },
      );
      const narrowStart = calls.length;
      const narrowLink = await host({ action: "vault.home" });
      assert.equal(narrowLink.home.unlock, false);
      assert.equal(narrowLink.home.account.strong, false);
      assert(
        !calls
          .slice(narrowStart)
          .some((c) => c.path.startsWith("/op/passkey/")),
      );
      toolsCard.grants[3] = protectedGrant;
      state.cards.push({
        ...toolsCard,
        id: "narrow",
        name: "Narrow",
        grants: [
          makeGrant(["secrets.read.*"]),
          makeGrant(["values.read.*"], { needsPasskey: true }),
        ],
      });
      const beforeMixed = calls.length;
      const discover = await host({ action: "vault.home" });
      assert.equal(discover.home.vaults.length, 0);
      assert(!discover.home.catalog.entries.some((e) => e.kind === "value"));
      assert(
        discover.home.catalog.entries.some(
          (e) => e.key === "LIMITED" && e.access === "Copy",
        ),
      );
      assert(
        !discover.home.catalog.requests.some((r) => r.cardId === "narrow"),
      );
      assert.deepEqual(
        calls
          .splice(beforeMixed)
          .map((c) => c.path)
          .sort(),
        [
          "/op/deploy.context",
          "/op/passkey/deploy.context",
          "/op/passkey/state.read",
          "/op/secrets.list",
          "/op/state.read",
        ],
      );
      state.cards.pop();
      assert(
        (
          await host({
            action: "vault.secret",
            kind: "value",
            scope: discover.home.catalog.scope,
            secretKey: "PLAIN",
            access: "Copy",
            cardId: "tools",
          })
        ).error,
      );
      assert((await host({ action: "vault.add-item", kind: "value" })).error);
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
      const changedLink = await host({ action: "vault.home" });
      assert.match(changedLink.error, /Link this extension again/);
      assert(!changedLink.lock && !changedLink.home);
      assert.match(
        (await host({ action: "vault.catalog" })).error,
        /Link this extension again/,
      );
      await cli(["connect", "shared"]);
      await cli(["chrome", id]);
      const limitedStart = calls.length;
      const limited = await host({ action: "vault.home" });
      assert.equal(limited.home.account.strong, false);
      assert.equal(limited.home.unlock, false);
      assert.equal(limited.home.catalog, undefined);
      assert.deepEqual(
        calls.slice(limitedStart).map((c) => c.path),
        ["/op/state.read"],
      );
      await cli(["connect", "shared", "--passkey"]);
      await cli(["chrome", id]);
      const before = calls.length;
      writeFileSync(join(root, "proof-expired"), "");
      const linked = await host({ action: "vault.home" });
      assert.equal(linked.home.unlock, true);
      rmSync(join(root, "proof-expired"));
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
      assert.equal(
        calls.at(-1).path,
        "/op/secrets.read",
        "A saved vault preference stays local to the vault",
      );
      const timedRequest = { ...request, secretKey: "APPROVAL", access: "Ask" };
      toolsCard.grants.push(
        makeGrant(["secrets.read.APPROVAL"], { endsAt: Date.now() + 60000 }),
      );
      approved = true;
      assert.equal((await host(timedRequest)).copy, "synthetic-login-value");
      assert(!approved);
      toolsCard.grants.pop();
      const expiredGrant = await host({ ...timedRequest, access: "Copy" });
      assert(expiredGrant.error && !expiredGrant.lock && !expiredGrant.copy);
      state.zone = "new.example.invalid";
      assert((await host(request)).lock);
      state.zone = "vault.example.invalid";
      state.viewer.memberId = "friend";
      assert((await host(request)).lock);
      state.viewer.memberId = "member";
      const staleKey = await host({ ...request, secretKey: "LOCKED" });
      assert(staleKey.error && !staleKey.lock && !staleKey.copy);
      const fields = {
        action: "vault.form-values",
        scope: catalog.scope,
        cardId: "tools",
        keys: ["PLAIN"],
      };
      assert(
        (await host(fields)).error,
        "A secrets-only link cannot fill ordinary fields",
      );
      const legacy = JSON.parse(
        await cli(
          ["--desktop"],
          [
            JSON.stringify({
              action: "chrome-link",
              id,
              strong: true,
              revision: (await linkStatus()).revision,
            }),
          ],
        ),
      );
      assert(
        legacy.chrome.secrets && !legacy.chrome.values,
        "An older desktop cannot opt in to values",
      );
      assert((await host(fields)).error);
      const updateLink = async (extension) =>
        JSON.parse(
          await cli(
            ["--desktop"],
            [
              JSON.stringify({
                action: "chrome-link",
                id: extension,
                revision: legacy.chrome.revision,
                items: true,
                updateLink: true,
              }),
            ],
          ),
        );
      assert.match((await updateLink("b".repeat(32))).error, /link changed/);
      assert((await host(fields)).error);
      const updatedLink = await updateLink(legacy.chrome.extension);
      assert.equal(updatedLink.chrome.extension, id);
      assert.equal(updatedLink.chrome.values, true);
      assert.match((await updateLink(id)).error, /link changed/);
      const selected = calls.length;
      assert.deepEqual((await host(fields)).values, ["Demo City"]);
      assert.deepEqual(
        calls.slice(selected).map((c) => c.op),
        ["state.read", "values.read"],
      );
      const invalid = calls.length;
      for (const keys of [
        [],
        ["PLAIN", "DIRECT"],
        ["PLAIN", "PLAIN"],
        ["KITPASS_RESTORE"],
        ["APPROVAL"],
      ]) {
        const result = await host({ ...fields, keys });
        assert(result.error && !result.values);
      }
      state.viewer.memberId = "friend";
      assert((await host(fields)).error);
      state.viewer.memberId = "member";
      state.pauseMode = "pause";
      assert((await host(fields)).error);
      state.pauseMode = "off";
      assert(calls.slice(invalid).every((c) => c.op === "state.read"));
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
    const listedLogin = (await host({ action: "list", stamp })).entries.find(
      (e) => e.key === result.key,
    );
    assert(listedLogin);
    if (managed) assert.equal(listedLogin.label, "Doc site");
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
      await cli(["connect", "shared"]);
      const ordinaryStart = calls.length;
      store.grants[0].needsPasskey = true;
      store.grants.push(
        makeGrant(["secrets.read." + result.key], { needsPasskey: false }),
      );
      const recipient = await host({ action: "vault.open" });
      assert.equal(recipient.owner, false);
      const upgraded = await host({
        action: "vault.home",
        strong: true,
        scope: recipient.scope,
      });
      assert.equal(upgraded.home.vaults[0].owner, true);
      assert.equal(upgraded.home.resumeVault, false);
      assert.equal(
        (await host({ action: "vault.open", strong: true })).owner,
        true,
      );
      store.grants.pop();
      store.grants[0].needsPasskey = false;
      assert.deepEqual(
        calls.splice(ordinaryStart).map((c) => c.path),
        [
          "/op/state.read",
          "/op/passkey/state.read",
          "/op/passkey/state.read",
          "/op/passkey/secrets.list",
          "/op/passkey/secrets.inject",
        ],
      );
      await cli(["connect", "shared", "--passkey"]);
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
          const manual = welcome.getByText("Need a link ID?");
          await manual.waitFor({ timeout: 6000 });
          assert.equal(await welcome.getByRole("alert").count(), 0);
          assert(!(await welcome.getByText("Copy link ID").isVisible()));
          if (process.env.KITPASS_SHOTS)
            await welcome.screenshot({
              path: join(process.env.KITPASS_SHOTS, "chrome-welcome.png"),
              fullPage: true,
            });
          await manual.click();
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
          const retry = welcome.getByRole("button", { name: "Try again" });
          await retry.click();
          const alert = welcome.getByRole("alert");
          await alert.waitFor({ timeout: 6000 });
          assert.match(await alert.innerText(), /Check the Chrome link/);
          if (!(await welcome.locator("details").evaluate((d) => d.open)))
            await manual.click();
          const buttonBox = await retry.boundingBox();
          const errorBox = await alert.boundingBox();
          assert(
            buttonBox.y + buttonBox.height <= errorBox.y,
            "Link feedback must leave Try again visible",
          );
          if (process.env.KITPASS_SHOTS)
            await welcome.screenshot({
              path: join(process.env.KITPASS_SHOTS, "chrome-retry.png"),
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
                  revision: (await linkStatus()).revision,
                  items: true,
                }),
              ],
            ),
          );
          assert(
            link.chrome.current &&
              link.chrome.secrets &&
              link.chrome.values &&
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
          // An ordinary vault and an unrelated protected value can coexist.
          await cli(["connect", "shared"]);
          const prior = calls.length;
          const plain = toolsCard.grants[1];
          toolsCard.grants[1] = makeGrant([
            "secrets.list",
            "secrets.read.DIRECT",
          ]);
          toolsCard.grants.push(
            makeGrant(["values.read.PLAIN"], { needsPasskey: true }),
          );
          const finderUrl =
            "chrome-extension://" + extensionId + "/index.html?full";
          const allCards = state.cards;
          const expired = join(root, "proof-expired");
          state.cards = [protectedTools];
          const requireSession = join(root, "require-session");
          rmSync(join(root, "demo-session"), { force: true });
          writeFileSync(requireSession, "");
          await full.goto(finderUrl);
          await wait("Sign in to Kitshn");
          await shot("chrome-sign-in");
          await click("Sign in with a passkey");
          await wait("DEMO-1234");
          await wait("vault.example.invalid · Passkey");
          await wait("PLAIN");
          rmSync(requireSession);
          // Proof can expire between rendering a row and acting on it.
          // A popup must keep its selection through the separate confirmation
          // tab without replaying either the copy or the value-bearing list.
          for (const load of [false, true]) {
            state.cards = load ? [store, mixedListing] : [protectedTools];
            rmSync(expired, { force: true });
            await full.goto(finderUrl.split("?")[0]);
            await wait("vault.example.invalid · Passkey");
            const facet = load ? "Access" : "Values";
            const query = load ? "Narr" : "PLAIN";
            await click(facet);
            await full.getByRole("searchbox").fill(query);
            await wait(load ? "Load names" : "Copy value");
            writeFileSync(expired, "");
            await click(load ? "Load names" : "Copy value");
            await wait("Confirm with a passkey");
            const opened = ctx.waitForEvent("page");
            await click("Open tab to confirm");
            const next = await opened;
            await next
              .getByRole("button", { name: "Back", exact: true })
              .click();
            await next
              .getByRole("button", { name: facet, exact: true, pressed: true })
              .waitFor();
            assert.equal(await next.getByRole("searchbox").inputValue(), query);
            if (load)
              assert.equal(
                await next.locator(".chosen strong").innerText(),
                "Narrow",
              );
            else assert.equal(await next.locator(".chosen").count(), 0);
            await next.close();
          }
          state.cards = [protectedTools];
          writeFileSync(expired, "");
          await full.goto(finderUrl);
          await wait("Passkey needed");
          await wait("member@example.invalid");
          assert.equal(await full.locator(".secret-row").count(), 0);
          assert.equal(
            await full
              .getByText("Confirm with passkey", { exact: true })
              .count(),
            1,
          );
          assert.doesNotMatch(
            await full.locator("body").innerText(),
            /No items|No matches|0 results|New vault|APPROVAL|PLAIN|Access/,
          );
          await shot("chrome-passkey-needed");
          await full.setViewportSize({ width: 390, height: 590 });
          await full.goto(finderUrl.split("?")[0]);
          await wait("Open tab to confirm");
          await shot("popup-passkey-needed");
          assert(
            await full.evaluate(
              () =>
                document.body.scrollWidth <= innerWidth &&
                document
                  .querySelector(".confirm-access button")
                  .getBoundingClientRect().bottom < innerHeight,
            ),
          );
          await click("Values");
          await full.getByRole("searchbox").fill("PLAIN");
          const openedTab = ctx.waitForEvent("page");
          await click("Open tab to confirm");
          const handoff = await openedTab;
          await handoff.getByText("Confirm with a passkey").waitFor();
          assert.match(
            await handoff.locator("body").innerText(),
            /member@example.invalid/,
          );
          assert.equal(handoff.url(), finderUrl);
          assert.equal(
            await worker.evaluate(
              async () =>
                (await chrome.storage.session.get("confirmation")).confirmation,
            ),
            undefined,
          );
          await handoff
            .getByRole("button", { name: "Back", exact: true })
            .click();
          await handoff.getByText("No matches in visible items").waitFor();
          assert.equal(
            await handoff.getByRole("searchbox").inputValue(),
            "PLAIN",
          );
          await handoff
            .getByRole("button", { name: "Values", exact: true, pressed: true })
            .waitFor();
          await handoff.reload();
          await handoff.getByText("Passkey needed").waitFor();
          await handoff.close();
          // A mixed list can change order at confirmation. The selected key
          // must survive the move to a tab, and a different account must not
          // inherit a prior search or confirmation.
          state.cards = [toolsCard];
          await full.goto(finderUrl.split("?")[0]);
          await wait("Open tab to confirm");
          await click("Secrets");
          const popupSearch = full.getByRole("searchbox");
          await popupSearch.fill("Build");
          await popupSearch.press("ArrowDown");
          const chosen = await full.locator(".chosen strong").innerText();
          assert.notEqual(
            chosen,
            await full.locator(".secret-row strong").first().innerText(),
          );
          const mixedTab = ctx.waitForEvent("page");
          await click("Open tab to confirm");
          const continued = await mixedTab;
          await continued
            .getByRole("button", { name: "Back", exact: true })
            .click();
          await continued.locator(".chosen strong").waitFor();
          assert.equal(
            await continued.locator(".chosen strong").innerText(),
            chosen,
          );
          assert.equal(
            await continued.getByRole("searchbox").inputValue(),
            "Build",
          );
          await continued.close();
          state.cards = [protectedTools];
          for (const until of [0, Date.now() + 30_000]) {
            await worker.evaluate(
              async (until) =>
                chrome.storage.session.set({
                  confirmation: {
                    nonce: "previous",
                    viewer: "different-account",
                    position: { query: "old search", facet: "Secrets" },
                    until,
                  },
                }),
              until,
            );
            await full.goto(finderUrl + "&confirm=previous");
            await wait("Passkey needed");
            assert.equal(await full.getByRole("searchbox").inputValue(), "");
            assert.equal(
              await worker.evaluate(
                async () =>
                  (await chrome.storage.session.get("confirmation"))
                    .confirmation,
              ),
              undefined,
            );
          }
          await full.setViewportSize({ width: 1280, height: 800 });
          await full.goto(finderUrl);
          await wait("Passkey needed");
          await click("Values");
          const protectedSearch = full.getByRole("searchbox");
          await protectedSearch.fill("PLAIN");
          await click("Confirm with passkey");
          await wait("DEMO-1234");
          await click("Cancel sign-in");
          await wait("No matches in visible items");
          assert.equal(await protectedSearch.inputValue(), "PLAIN");
          await full
            .getByRole("button", { name: "Values", exact: true, pressed: true })
            .waitFor();
          await click("Confirm with passkey");
          await wait("DEMO-1234");
          await wait("Copy value");
          await wait("vault.example.invalid · Passkey");
          assert.equal(await protectedSearch.inputValue(), "PLAIN");
          assert.equal(await full.locator(".secret-row").count(), 1);
          await full
            .getByRole("button", { name: "Values", exact: true, pressed: true })
            .waitFor();
          await shot("chrome-passkey-confirmed");
          await full.reload();
          await wait("DIRECT");
          assert.equal(await full.locator(".secret-row").count(), 5);
          assert(
            calls
              .slice(prior)
              .every((c) => ["state.read", "deploy.context"].includes(c.op)),
          );
          state.cards = [hidden];
          await full.goto(finderUrl);
          await wait("Item names are hidden");
          await click("Open access");
          await wait("Design");
          assert.equal(await full.locator(".secret-row").count(), 1);
          state.cards = [];
          await full.goto(finderUrl);
          await wait("No items yet");
          assert.equal(await full.locator(".confirm-access").count(), 0);
          // Starting with a closed vault and no other named keys cannot
          // select that vault after an explicit Load names.
          state.cards = [
            store,
            {
              ...toolsCard,
              id: "narrow",
              name: "Narrow",
              grants: [makeGrant(["values.read.*", "secrets.read.*"])],
            },
          ];
          await full.goto(finderUrl);
          await wait("Open vault");
          await click("Access");
          await click("Load names");
          await wait("LIMITED");
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "LIMITED",
          );
          state.cards = allCards;
          await full.goto(finderUrl);
          await wait("Open vault");
          await full.getByRole("searchbox").fill("PLAIN");
          await wait("Copy value");
          await wait("vault.example.invalid · Passkey");
          assert(!calls.slice(prior).some((c) => c.op === "values.read"));
          await full.getByRole("searchbox").press("Escape");
          await click("Open vault");
          await wait("Doc site");
          assert.deepEqual(
            calls.slice(-3).map((c) => c.path),
            ["/op/state.read", "/op/secrets.list", "/op/secrets.inject"],
          );
          await click("All items");
          await wait("Manage logins");
          const readSession = () =>
            worker.evaluate(
              async () => (await chrome.storage.session.get("session")).session,
            );
          const ordinarySession = await readSession();
          assert.equal(ordinarySession.view.passkey, false);
          assert.equal(ordinarySession.catalogProof, true);
          const proofPage = await ctx.newPage();
          await proofPage.route(url + "/ordinary", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: '<input autocomplete="address-level2">',
            }),
          );
          await proofPage.goto(url + "/ordinary");
          await proofPage.focus("input");
          const proofBrowser = await ctx.browser().newBrowserCDPSession();
          const proofTarget = (
            await proofBrowser.send("Target.getTargets", {
              filter: [{ type: "tab" }, { exclude: true }],
            })
          ).targetInfos.find((t) => t.url === proofPage.url());
          await proofBrowser.send("Extensions.triggerAction", {
            id: extensionId,
            targetId: proofTarget.targetId,
          });
          await full.waitForFunction(() => {
            const p = chrome.extension.getViews({ type: "popup" })[0];
            return (
              p?.document.querySelector(".token.login") &&
              p.document.body.innerText.includes("Fill field")
            );
          });
          assert.deepEqual(
            calls
              .slice(-2)
              .map((c) => c.path)
              .sort(),
            ["/op/passkey/deploy.context", "/op/passkey/state.read"],
          );
          await full.evaluate(() =>
            chrome.extension.getViews({ type: "popup" })[0].close(),
          );
          await proofBrowser.detach();
          await proofPage.close();
          writeFileSync(join(root, "proof-expired"), "");
          await full.reload();
          await wait("Manage logins");
          const expiredSession = await readSession();
          assert.equal(expiredSession.catalogProof, false);
          assert.equal(expiredSession.view.passkey, false);
          assert(
            !calls
              .splice(prior)
              .some((c) => c.op === "values.read" || c.op === "secrets.read"),
          );
          toolsCard.grants.pop();
          toolsCard.grants[1] = plain;
          await cli(["connect", "shared", "--passkey"]);
          writeFileSync(join(root, "proof-expired"), "");
          await full.goto(
            "chrome-extension://" + extensionId + "/index.html?full&confirm",
          );
          await wait("Use passkey");
          assert.equal(
            await full
              .getByText("Confirm with a passkey", { exact: true })
              .count(),
            0,
          );
          assert(!full.url().includes("confirm"));
          await wait("APPROVAL");
          const ordinary = calls.length;
          await full.reload();
          await wait("APPROVAL");
          assert.deepEqual(
            calls
              .slice(ordinary)
              .map((c) => c.path)
              .sort(),
            ["/op/deploy.context", "/op/state.read"],
          );
          const launch = calls.length;
          delayDiscovery = Promise.withResolvers();
          await full.goto(
            "chrome-extension://" + extensionId + "/index.html?full",
          );
          const filter = full.getByRole("searchbox");
          try {
            await filter.fill("app build");
            assert.equal(
              await full.locator(".finder-results").getAttribute("aria-busy"),
              "true",
            );
          } finally {
            delayDiscovery.resolve();
            delayDiscovery = undefined;
          }
          await wait("APPROVAL");
          assert.equal(await filter.inputValue(), "app build");
          assert.equal(await full.locator(".secret-row").count(), 1);
          await filter.press("Escape");
          assert.deepEqual(
            calls
              .slice(launch)
              .map((c) => c.op)
              .sort(),
            ["deploy.context", "state.read"],
          );
          assert.equal(await full.getByText("Sign in with Kitshn").count(), 0);
          await shot("managed-gate");
          await click("Use passkey");
          await wait("DEMO-1234");
          await wait("member@example.invalid");
          await shot("chrome-passkey");
          await click("Cancel sign-in");
          await wait("APPROVAL");
          await click("Use passkey");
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
          await click("Refresh items");
          await full.locator(".finder-results[aria-busy=false]").waitFor();
          await wait("APPROVAL");
          assert.deepEqual(
            calls
              .slice(catalogStart)
              .map((c) => c.op)
              .sort(),
            ["deploy.context", "state.read"],
          );
          await shot("catalog");
          await full.setViewportSize({ width: 390, height: 580 });
          await shot("catalog-small");
          assert(
            await full.evaluate(() => document.body.scrollWidth <= innerWidth),
          );
          await full.setViewportSize({ width: 1280, height: 800 });
          // Reordering or deleting rows cannot move Enter to another value.
          const refreshItems = async () => {
            await click("Refresh items");
            await full.locator(".finder-results[aria-busy=false]").waitFor();
          };
          await click("Values");
          values.set("TOWN", "Town");
          await refreshItems();
          await filter.press("ArrowDown");
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "TOWN",
          );
          values.set("COUNTY", "County");
          await refreshItems();
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "TOWN",
          );
          values.delete("TOWN");
          await refreshItems();
          assert.equal(await full.locator(".chosen").count(), 0);
          await filter.press("Enter");
          assert.equal(
            await full.locator(".finder-results").getAttribute("aria-busy"),
            "false",
          );
          await filter.press("ArrowDown");
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "PLAIN",
          );
          values.delete("COUNTY");
          await click("Access");
          await wait("Design");
          assert.equal(await full.locator(".secret-row").count(), 1);
          assert.equal(await full.getByText("HIDDEN_NAME").count(), 0);
          const position = state.cards.indexOf(hidden);
          assert(position >= 0);
          state.cards.splice(position, 1);
          await refreshItems();
          await full
            .getByRole("button", { name: "All", exact: true, pressed: true })
            .waitFor();
          assert.equal(await full.locator(".chosen").count(), 0);
          const missing = calls.length;
          await filter.press("Enter");
          assert.equal(
            await full.locator(".finder-results").getAttribute("aria-busy"),
            "false",
          );
          assert.equal(calls.length, missing);
          state.cards.splice(position, 0, hidden);
          await refreshItems();
          await click("Access");
          state.cards.push({
            ...toolsCard,
            id: "narrow",
            name: "Narrow",
            grants: [makeGrant(["values.read.*", "secrets.read.*"])],
          });
          const beforeLoad = calls.length;
          await click("Refresh items");
          await wait("Load names");
          assert(!calls.slice(beforeLoad).some((c) => c.op === "secrets.list"));
          refuseNarrow = true;
          await click("Load names");
          await wait("Could not list Narrow");
          await filter.fill("DIRECT");
          assert.equal(await full.locator(".secret-row").count(), 1);
          await click("Access");
          refuseNarrow = false;
          await click("Load names");
          await wait("LIMITED");
          assert.equal(await filter.inputValue(), "Narrow");
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "LIMITED",
          );
          assert.equal(await full.locator(".secret-row").count(), 2);
          assert.equal(
            await full.getByText("demo-plain-must-not-appear").count(),
            0,
          );
          assert.equal(
            calls.slice(beforeLoad).filter((c) => c.op === "secrets.list")
              .length,
            2,
          );
          state.cards.pop();
          await click("Secrets");
          await click("New item");
          await wait("New item");
          await full.getByLabel("Key name").fill("HOME_CITY");
          await click("Value");
          await full.getByLabel("Plain value").fill("Demo Town");
          await click("Secret");
          assert.equal(await full.getByLabel("Sealed secret").inputValue(), "");
          await click("Value");
          await full.getByLabel("Plain value").fill("Demo Town");
          await shot("new-value");
          await click("Save item");
          await wait("Item saved");
          assert.equal(values.get("HOME_CITY"), "Demo Town");
          assert.equal(
            await full
              .getByRole("button", { name: "Values", exact: true })
              .getAttribute("aria-pressed"),
            "true",
          );
          assert.equal(
            await full.locator(".chosen strong").innerText(),
            "HOME_CITY",
          );
          await click("Edit HOME_CITY");
          assert.equal(await full.getByLabel("Plain value").inputValue(), "");
          await full
            .getByLabel("Plain value")
            .fill("Demo Village\nExample Road");
          await click("Replace content");
          await wait("Item saved");
          assert.equal(values.get("HOME_CITY"), "Demo Village\nExample Road");
          await click("Edit HOME_CITY");
          await click("Delete");
          await click("Confirm delete");
          await wait("Item deleted");
          assert(!values.has("HOME_CITY"));
          await click("All");
          await filter.fill("LOCKED");
          assert.equal(await full.locator(".secret-row").count(), 1);
          await click("Copy request");
          await wait("Request copied");
          assert(await full.evaluate(() => window.copiedRequest));
          assert(
            !calls.slice(catalogStart).some((c) => c.op === "secrets.read"),
          );
          await filter.fill("APPROVAL");
          await filter.press("Shift+Enter");
          assert.equal(
            await full.locator(".finder-results").getAttribute("aria-busy"),
            "false",
          );
          await click("Request & copy");
          await wait("Waiting for Kitshn approval");
          const noticeBox = await full
            .locator(".finder .notice.pending")
            .boundingBox();
          const cardBox = await full.locator(".finder-content").boundingBox();
          assert(
            noticeBox &&
              cardBox &&
              noticeBox.x >= cardBox.x &&
              noticeBox.x + noticeBox.width <= cardBox.x + cardBox.width,
            "Finder notice must stay inside the finder card",
          );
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
          await click("Refresh items");
          await wait("Kitshn is paused");
          assert.equal(await full.locator(".secret-row").count(), 0);
          state.pauseMode = "off";
          await click("Try again");
          await wait("APPROVAL");
          const earlier = await ctx.newPage();
          earlier.setDefaultTimeout(15000);
          await earlier.goto(finderUrl);
          await earlier.getByText("APPROVAL", { exact: true }).waitFor();
          assert.equal(
            await earlier.getByText("Doc site", { exact: true }).count(),
            0,
          );
          await full.bringToFront();
          await click("Open vault");
          await wait("Doc site");
          const refreshEarlier = () =>
            earlier.getByRole("button", { name: "Refresh items" }).click();
          await refreshEarlier();
          await earlier.getByText("Doc site", { exact: true }).waitFor();
          assert.equal((await readSession()).view.items.length, 1);
          await earlier
            .getByRole("button", { name: "Logins", exact: true })
            .click();
          await earlier
            .getByRole("button", { name: "New login", exact: true })
            .click();
          await earlier.getByRole("heading", { name: "New login" }).waitFor();
          await earlier.keyboard.press("Escape");
          await earlier.getByRole("button", { name: "All items" }).click();
          await earlier.getByRole("button", { name: "New item" }).click();
          await earlier
            .getByRole("button", { name: "Login", exact: true })
            .click();
          await earlier.getByRole("heading", { name: "New login" }).waitFor();
          await earlier.keyboard.press("Escape");
          await earlier.getByRole("button", { name: "All items" }).click();
          await earlier.getByText("Doc site", { exact: true }).waitFor();
          assert.equal(await full.locator("input[type=password]").count(), 0);
          const nativeView = await host({ action: "vault.open" }, extensionId);
          assert(
            nativeView.owner &&
              nativeView.items.length === 1 &&
              !("password" in nativeView.items[0]),
          );
          assert(!JSON.stringify(nativeView).includes("synthetic-login-value"));
          previewOverride = true;
          const blocked = await host(
            {
              action: "vault.use-login",
              scope: nativeView.scope,
              key: result.key,
              account: nativeView.items[0],
            },
            extensionId,
          );
          assert(
            blocked.lock && !blocked.item && blocked.error.includes("preview"),
          );
          previewOverride = false;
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
              "Doc Test login," + url + ",person,fixture-value,",
              "Duplicate," + url + ",person,ignored,",
              "Bad,file:///bad,user,ignored,",
            ].join("\n"),
          );
          await full.locator("input[type=file]").setInputFiles(csv);
          await wait("1 new · 0 changed");
          const opener = await ctx.newPage();
          opener.setDefaultTimeout(15000);
          await opener.goto(finderUrl);
          await opener.getByText("Doc site", { exact: true }).waitFor();
          const openingVault = {
            ...Promise.withResolvers(),
            started: Promise.withResolvers(),
          };
          delayOpen = openingVault;
          const slow = {
            ...Promise.withResolvers(),
            remaining: 2,
            started: Promise.withResolvers(),
          };
          let slowTimer;
          try {
            await opener.getByRole("button", { name: "Manage logins" }).click();
            const timeout = new Promise((_, reject) => {
              slowTimer = setTimeout(
                () =>
                  reject(Error("A concurrent view did not request the vault.")),
                10000,
              );
            });
            await Promise.race([openingVault.started.promise, timeout]);
            delayDiscovery = slow;
            await refreshEarlier();
            await Promise.race([slow.started.promise, timeout]);
            delayDiscovery = undefined;
            await click("Confirm import");
            await wait("Test login");
          } finally {
            clearTimeout(slowTimer);
            delayOpen = undefined;
            delayDiscovery = undefined;
            openingVault.resolve();
            slow.resolve();
          }
          await opener
            .locator(".entryMain")
            .filter({ hasText: "Doc Test login" })
            .waitFor();
          assert.equal(await opener.locator(".entryMain").count(), 2);
          await earlier.getByText("Doc Test login", { exact: true }).waitFor();
          assert.equal((await readSession()).view.items.length, 2);
          await opener.close();
          await earlier.close();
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
          values.set("EMAIL", "person@example.invalid");
          values.set("POSTAL_CODE", "90210");
          values.set("FIRST_NAME", "Robin");
          values.set("LAST_NAME", "Lee");
          values.set("COUNTRY_CODE", "CA");
          await page.route(url + "/details", (route) =>
            route.fulfill({
              contentType: "text/html",
              body: '<form method="post"><input autocomplete="username"><input type="password"></form><form method="post"><input id="city" autocomplete="address-level2"><input type="email" id="mail" autocomplete="email"><input id="zip" autocomplete="postal-code"><input id="first" autocomplete="given-name"><input id="last" autocomplete="family-name" value="Keep"><select id="country" autocomplete="country"><option value="">Choose a country</option><option value="US">United States</option><option value="CA">Canada</option></select></form>',
            }),
          );
          await page.goto(url + "/details");
          await page.evaluate(() =>
            document.addEventListener("submit", (event) => {
              event.preventDefault();
              window.submitted = true;
            }),
          );
          await page.bringToFront();
          const browserSession = await ctx.browser().newBrowserCDPSession();
          const { targetInfos } = await browserSession.send(
            "Target.getTargets",
            { filter: [{ type: "tab" }, { exclude: true }] },
          );
          const targetInfo = targetInfos.find((t) => t.url === page.url());
          assert(targetInfo);
          const opening = calls.length;
          await page.focus("#city");
          await browserSession.send("Extensions.triggerAction", {
            id: extensionId,
            targetId: targetInfo.targetId,
          });
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector(".finder .token.login"),
          );
          assert.deepEqual(
            calls
              .slice(opening)
              .map((c) => c.path)
              .sort(),
            [
              "/op/deploy.context",
              "/op/passkey/deploy.context",
              "/op/passkey/state.read",
              "/op/state.read",
            ],
          );
          const metadata = await worker.evaluate(
            async () =>
              (await chrome.storage.session.get("session")).session.view,
          );
          assert.equal(metadata.items.length, 2);
          assert.deepEqual(Object.keys(metadata).sort(), [
            "items",
            "owner",
            "passkey",
            "scope",
          ]);
          assert(metadata.items.every((i) => !i.note && !("password" in i)));
          assert(!JSON.stringify(metadata).includes("private note"));
          const popupTarget = (
            await browserSession.send("Target.getTargets")
          ).targetInfos.find(
            (t) =>
              t.url === "chrome-extension://" + extensionId + "/index.html",
          );
          assert(popupTarget);
          const { sessionId } = await browserSession.send(
            "Target.attachToTarget",
            { targetId: popupTarget.targetId },
          );
          let eventId = 0;
          async function popupAction(label) {
            const point = await full.evaluate((text) => {
              const p = chrome.extension.getViews({ type: "popup" })[0];
              const button = [...p.document.querySelectorAll("button")].find(
                (b) => b.textContent === text,
              );
              if (
                !button ||
                button.disabled ||
                p.document.body.scrollWidth > p.innerWidth
              )
                throw Error("Unavailable action or popup overflow: " + text);
              button.scrollIntoView({ block: "center" });
              const box = button.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            }, label);
            for (const type of ["mousePressed", "mouseReleased"])
              await browserSession.send("Target.sendMessageToTarget", {
                sessionId,
                message: JSON.stringify({
                  id: ++eventId,
                  method: "Input.dispatchMouseEvent",
                  params: { type, ...point, button: "left", clickCount: 1 },
                }),
              });
          }
          async function popupShot(name) {
            if (!process.env.KITPASS_SHOTS) return;
            const id = ++eventId;
            const data = new Promise((resolve, reject) => {
              const timer = setTimeout(
                () => reject(Error("Popup screenshot timeout")),
                3000,
              );
              function receive(event) {
                if (event.sessionId !== sessionId) return;
                const msg = JSON.parse(event.message);
                if (msg.id !== id) return;
                browserSession.off("Target.receivedMessageFromTarget", receive);
                clearTimeout(timer);
                resolve(msg.result.data);
              }
              browserSession.on("Target.receivedMessageFromTarget", receive);
            });
            await browserSession.send("Target.sendMessageToTarget", {
              sessionId,
              message: JSON.stringify({ id, method: "Page.captureScreenshot" }),
            });
            writeFileSync(
              join(process.env.KITPASS_SHOTS, name + ".png"),
              Buffer.from(await data, "base64"),
            );
          }
          await full
            .waitForFunction(() => {
              const p = chrome.extension.getViews({ type: "popup" })[0];
              const footer = p?.document.querySelector(".finder footer");
              return (
                footer &&
                footer.getBoundingClientRect().bottom <= p.innerHeight &&
                p.document.querySelector(".finder-results").clientHeight >= 165
              );
            })
            .catch(async (error) => {
              await popupShot("items-popup-layout");
              const geometry = await full.evaluate(() => {
                const p = chrome.extension.getViews({ type: "popup" })[0];
                if (!p) return "Popup closed";
                return [
                  p.innerWidth,
                  p.innerHeight,
                  p.document
                    .querySelector(".finder footer")
                    ?.getBoundingClientRect().bottom,
                  p.document.querySelector(".finder-results")?.clientHeight,
                ];
              });
              throw new Error(
                "Popup width, height, footer bottom and results height: " +
                  geometry,
                { cause: error },
              );
            });
          await popupShot("items-popup");
          await full.evaluate(() => {
            const p = chrome.extension.getViews({ type: "popup" })[0];
            const doc = p.document;
            const input = doc.querySelector('input[type="search"]');
            const query = (s) => {
              Object.getOwnPropertyDescriptor(
                p.HTMLInputElement.prototype,
                "value",
              ).set.call(input, s);
              input.dispatchEvent(new p.Event("input", { bubbles: true }));
            };
            query("doc");
            if (
              doc.querySelectorAll(".secret-row").length !== 2 ||
              doc.querySelector(".chosen strong")?.textContent !==
                "Doc Test login"
            )
              throw Error("The current site lost priority during search.");
            query("");
            doc.querySelector('[aria-label="New item"]').click();
          });
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector(".item-editor"),
          );
          assert(
            await full.evaluate(
              () =>
                !chrome.extension
                  .getViews({ type: "popup" })[0]
                  .document.querySelector('[aria-label="Open full vault"]'),
            ),
          );
          await popupAction("Cancel");
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector('[aria-label="Open full vault"]'),
          );
          const filling = calls.length;
          await popupAction("Fill field");
          await full.waitForFunction(
            () =>
              chrome.extension
                .getViews({ type: "popup" })[0]
                ?.document.querySelector(".notice,.error"),
            undefined,
            { timeout: 6000 },
          );
          const status = await full.evaluate(
            () =>
              chrome.extension
                .getViews({ type: "popup" })[0]
                .document.querySelector(".notice,.error")?.textContent,
          );
          assert.match(status, /filled on/);
          assert.equal(await page.locator("#city").inputValue(), "Demo City");
          assert.deepEqual(
            calls.slice(filling).map((c) => c.op),
            ["state.read", "values.read"],
          );
          const reviewing = calls.length;
          await popupAction("Review form");
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector(".contact-review,.error"),
          );
          assert.deepEqual(
            await full.evaluate(() => {
              const doc = chrome.extension.getViews({ type: "popup" })[0]
                .document;
              const selectors = doc.querySelectorAll(
                ".contact-review .choices select",
              );
              return Array.from(selectors, (s) => s.value);
            }),
            ["EMAIL", "POSTAL_CODE", "FIRST_NAME", "COUNTRY_CODE"],
          );
          assert.equal(
            calls.length,
            reviewing,
            "Review must not read any values",
          );
          await popupShot("contact-review");
          await full.evaluate(() => {
            const p = chrome.extension.getViews({ type: "popup" })[0];
            const doc = p.document;
            const submit = doc
              .querySelector(".contact-review .primary")
              .getBoundingClientRect();
            const choices = doc
              .querySelector(".choices")
              .getBoundingClientRect();
            if (
              submit.bottom > p.innerHeight ||
              choices.bottom > submit.top ||
              choices.height < 90 ||
              doc.querySelector(".choices").scrollHeight >
                doc.querySelector(".choices").clientHeight
            )
              throw Error("The contact fields overlap the submit button.");
            if (
              doc.body.innerText.includes("person@example.invalid") ||
              doc.querySelector('[aria-label="Open full vault"]') ||
              doc.querySelector('option[value="DIRECT"]')
            )
              throw Error("Unexpected content");
            const skip = doc.querySelectorAll(
              ".contact-review .choices select",
            )[1];
            skip.value = "";
            skip.dispatchEvent(new p.Event("change", { bubbles: true }));
          });
          await popupAction("Fill 3 of 4 fields");
          await full.waitForFunction(() =>
            chrome.extension
              .getViews({ type: "popup" })[0]
              ?.document.querySelector(".notice,.error"),
          );
          assert.match(
            await full.evaluate(
              () =>
                chrome.extension
                  .getViews({ type: "popup" })[0]
                  .document.querySelector(".notice,.error").textContent,
            ),
            /3 fields filled/,
          );
          assert.deepEqual(
            await page
              .locator("form:last-child input")
              .evaluateAll((fields) => fields.map((i) => i.value)),
            ["Demo City", "person@example.invalid", "", "Robin", "Keep"],
          );
          assert.equal(await page.locator("#country").inputValue(), "CA");
          assert(!(await page.evaluate(() => window.submitted)));
          assert.deepEqual(
            calls
              .slice(reviewing)
              .map((c) => [c.op, c.key].filter(Boolean).join("."))
              .sort(),
            [
              "state.read",
              "values.read.COUNTRY_CODE",
              "values.read.EMAIL",
              "values.read.FIRST_NAME",
            ],
          );
          const loginRead = calls.length;
          await popupAction("Fill");
          await page.waitForFunction(
            () =>
              document.querySelector("input[type=password]").value ===
              "fixture-value",
          );
          assert.deepEqual(
            calls.slice(loginRead).map((c) => c.op),
            ["state.read", "secrets.list", "secrets.read"],
          );
          console.log(
            "Popup reused verified labels and filled one ordinary field, a contact form and one matching login",
          );
          for (const key of [
            "EMAIL",
            "POSTAL_CODE",
            "FIRST_NAME",
            "LAST_NAME",
            "COUNTRY_CODE",
          ])
            values.delete(key);
          await full.evaluate(() =>
            chrome.extension.getViews({ type: "popup" })[0].close(),
          );
          await page.close();
          await full.bringToFront();
          await full.locator("input[type=search]").fill("Test login");
          await full.locator("input[type=search]").press("Escape");
          assert.equal(
            await full.locator("input[type=search]").inputValue(),
            "",
          );
          await full.locator("input[type=search]").fill("Test login");
          await click("Edit");
          await wait("Edit login");
          await full.locator("input[type=password]").fill("changed-value");
          await click("Update login");
          await wait("Vault updated");
          const newId = (await cli(["search"], ["Test login"])).split(" ")[0];
          assert((await cli(["get", newId])) === "changed-value");
          await full.locator("input[type=search]").fill("Test login");
          await full.locator("input[type=search]").press("Escape");
          assert.equal(
            await full.locator("input[type=search]").inputValue(),
            "",
          );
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
          await click("Open vault");
          await wait("Test login");
          await full.locator("input[type=search]").fill("Test login");
          await full.locator("input[type=search]").press("Escape");
          assert.equal(
            await full.locator("input[type=search]").inputValue(),
            "",
          );
          await full.locator("input[type=search]").fill("Test login");
          await click("Edit");
          await click("Delete");
          await click("Confirm delete");
          await wait("Vault updated");
          await click("Edit");
          await wait("Edit login");
          await full.locator("input[type=password]").fill("unsaved draft");
          const epoch = await full.evaluate(async () => {
            const { session, epoch } = await chrome.storage.session.get([
              "session",
              "epoch",
            ]);
            await chrome.alarms.clear("lock");
            await chrome.storage.session.set({
              session: { ...session, until: Date.now() - 1 },
            });
            return epoch;
          });
          // A passive finder reply wins the race with the ordinary idle alarm.
          const idleTab = await ctx.newPage();
          await idleTab.goto(finderUrl);
          await wait("Manage logins");
          assert.notEqual(
            await worker.evaluate(
              async () => (await chrome.storage.session.get("epoch")).epoch,
            ),
            epoch,
          );
          await idleTab.close();
          assert.equal(await full.locator("input[type=password]").count(), 0);
          assert.equal(await full.getByText("Sign in with Kitshn").count(), 0);
          assert(
            !JSON.stringify(
              await worker.evaluate(() => chrome.storage.session.get()),
            ).includes("unsaved draft"),
          );
          await click("Manage logins");
          await wait("Doc site");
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
          await click("Open vault");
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
          await click("Open vault");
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
          (c.card === "tools" &&
            ["values.read", "secrets.read"].includes(c.op)) ||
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
