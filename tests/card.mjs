// Exercise the joined Kitshn executable against an isolated /op fixture. No machine credentials.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { mkdtempSync, rmSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "kitpass-card-"));
const binary = join(root, "test-cli");
let version = 0,
  value = null,
  now = Date.now(),
  deny = false,
  ask = false,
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
  pauseMode: "off",
  rooms: [{ id: "room", name: "Personal" }],
  cards: [store],
  members: ["member", "friend", "approver", "everyone"].map((id) => ({
    id,
    kind: "leaf",
    name: id,
    verifier: id === "everyone" ? "everyone" : "person",
    memberIds: [],
  })),
  myAsks: [],
  asksToAnswer: [],
};
const api = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks));
  const op = req.url.split("/").at(-1);
  calls.push({ path: req.url, op });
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
  if (op === "state.read") return ok(state);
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
  if (op === "secrets.list" && state.viewer.memberId === "friend")
    return refuse();
  if (op === "secrets.read" && state.viewer.memberId === "friend")
    return send({ ok: false, askId: "test-ask" });
  if (op === "secrets.list")
    return ok({
      keys: Array.from(secrets.keys(), (key) => ({ key, secret: true })),
    });
  if (op === "secrets.set") {
    assert.equal(body.preview, false);
    secrets.set(body.key, body.value);
    return ok({});
  }
  if (op === "secrets.read") {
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
  assert.equal(value.format, 2);
  assert(!JSON.stringify(value).includes("sample"));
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
        KITPASS_SHOTS: process.env.KITPASS_SHOTS,
        CARGO_HOME: process.env.HOME + "/.cargo",
        RUSTUP_HOME: process.env.HOME + "/.rustup",
        TMPDIR: process.env.TMPDIR,
      },
    );
  state.pauseMode = "pause";
  await cli(["share", id], ["friend", "15m", "approver", "yes", "share"], true);
  assert.equal(secrets.size, process.env.KITPASS_NATIVE ? 1 : 0);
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
  const wire = store.wires[0];
  state.viewer.memberId = "friend";
  store.grants.push({ ...wire, leafId: "friend", wireId: wire.id });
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
      if (extension !== id) {
        assert.equal(status, 1);
        assert.equal(buffers.length, 0);
        return;
      }
      assert.equal(status, 0);
      const data = Buffer.concat(buffers);
      assert.equal(data.readUInt32LE(), data.length - 4);
      return JSON.parse(data.subarray(4).toString());
    };
    assert(
      (await host({ action: "list" })).entries.some(
        (e) => e.key === result.key,
      ),
    );
    assert.equal(
      (await host({ action: "read", key: result.key })).item.password,
      "synthetic-login-value",
    );
    assert((await host({ action: "read", key: "SOMETHING_ELSE" })).error);
    await host({ action: "list" }, "b".repeat(32));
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
        ],
      });
      try {
        const worker =
          ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
        const extensionId = new URL(worker.url()).host;
        await cli(["chrome", extensionId]);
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
        const listed = await worker.evaluate(async () =>
          chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
            action: "list",
          }),
        );
        assert(
          listed.entries?.some((e) => e.key === result.key),
          listed.error,
        );
        const ok = await worker.evaluate(
          async (key) =>
            (
              await chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
                action: "read",
                key,
              })
            ).item?.origin === "https://example.invalid",
          result.key,
        );
        assert(ok);
        console.log("Chromium native messaging passed");
      } finally {
        await ctx.close();
      }
    }
  }
  now = wire.endsAt;
  await cli(["shared", result.key], [], true);
  await cli(["revoke", "unrelated"], [], true);
  await cli(["revoke", result.wireId]);
  assert.equal(store.wires.length, 0);
  await cli(["unshare", result.key], ["delete"]);
  stopWire = true;
  assert.match(await cli(["share", id], grant, true), /Share incomplete/);
  assert.equal(store.wires.length, 0);
  assert.match(await cli(["list"]), /Doc site/);
  env.KITPASS_PASSKEY = "1";
  await cli(["list"]);
  assert.equal(calls.at(-1).path, "/op/passkey/site.kv_get");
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
