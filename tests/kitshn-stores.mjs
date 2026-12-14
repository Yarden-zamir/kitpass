// After npm run build, set KITSHN_SOURCE to a Kitshn checkout with its dependencies.
// bun --no-env-file --no-install tests/kitshn-stores.mjs
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

assert(
  process.env.KITSHN_SOURCE,
  "Set KITSHN_SOURCE to a trusted Kitshn checkout.",
);
const source = resolve(process.env.KITSHN_SOURCE, "packages");
const edge = (name) => import(join(source, "edge/src/v3", name + ".ts"));
const { migrateV3 } = await edge("db/schema");
const { putCard, putMember, putWire, getValue } = await edge("db/store");
const { card } = await edge("db/testkit");
const { createRegistry } = await edge("plugins/registry");
const { sqlValues, sqlCards } = await edge("plugins/sql");
const { valuesPlugins } = await edge("plugins/stores");
const { loadGraph } = await edge("kernel/graph");
const { deployPlugin } = await edge("kernel/deploy");
const { introspectionPlugins } = await edge("kernel/introspect");
const { runOp, NO_ASK_HINT } = await edge("kernel/op");

// Adapt the Durable Object cursor and transaction to an in-memory SQLite database.
const db = new Database(":memory:");
const sql = {
  exec(statement, ...args) {
    const query = db.query(statement);
    if (!query.reader) return { rowsWritten: query.run(...args).changes };
    const rows = query.all(...args);
    return {
      [Symbol.iterator]: () => rows.values(),
      toArray: () => rows,
      one() {
        assert.equal(rows.length, 1);
        return rows[0];
      },
      rowsRead: rows.length,
      rowsWritten: 0,
    };
  },
};
const storage = { sql, transactionSync: (fn) => db.transaction(fn)() };
migrateV3(storage);
const registry = createRegistry([
  ...introspectionPlugins({
    sql,
    registry: () => registry,
    deployment: () => null,
  }),
  deployPlugin({ sql, storage }),
  ...valuesPlugins({
    masterKey: crypto.randomUUID(),
    cards: sqlCards(sql),
    rows: sqlValues(sql),
    graph: () => loadGraph(sql),
  }),
]);

const cardId = "daily";
putCard(
  sql,
  card(cardId, {
    name: "Daily",
    capabilities: { values_meta: { allowInPreviews: false } },
  }),
);
const grants = {
  owner: null,
  reader: ["secrets.read.API_KEY", "values.read.REGION"],
  person: ["values.read.REGION"],
  names: ["secrets.list"],
  contact: ["secrets.read.*", "values.read.*"],
  limited: ["secrets.list", "values.read.REGION"],
  approval: ["secrets.list", "values.read.REGION"],
  ask: ["secrets.read.API_KEY", "values.read.REGION"],
  viewer: null,
};
for (const [id, ops] of Object.entries(grants)) {
  putMember(sql, {
    id,
    kind: "leaf",
    verifier: "person",
    externalId: id + "@example.invalid",
    body: { name: id.toUpperCase() },
  });
  putWire(sql, {
    id: "wire-" + id,
    who: id,
    targetKind: "card",
    targetId: cardId,
    level: id === "viewer" ? "view" : "control",
    ops,
    needsPasskey: false,
    asks: id === "ask" ? "owner" : null,
    endsAt: null,
  });
}

putWire(sql, {
  id: "wire-proof",
  who: "person",
  targetKind: "card",
  targetId: cardId,
  level: "control",
  ops: ["secrets.read.API_KEY"],
  needsPasskey: true,
  asks: null,
  endsAt: null,
});
putWire(sql, {
  id: "wire-approval-ask",
  who: "approval",
  targetKind: "card",
  targetId: cardId,
  level: "control",
  ops: ["secrets.read.*"],
  needsPasskey: false,
  asks: "owner",
  endsAt: null,
});
const root = mkdtempSync(join(tmpdir(), "kitpass-stores-"));
const binary = resolve("dist/kitpass");
const token = crypto.randomUUID();
const askKey = crypto.getRandomValues(new Uint8Array(32));
async function invoke(memberId, name, input, requestId, passkey = false) {
  const caller = {
    memberId,
    passkey,
    preview: false,
    plugin: null,
    ask: NO_ASK_HINT,
  };
  const { result } = await runOp(storage, caller, name, input, Date.now(), {
    registry,
    askKey,
    body: null,
    requestId,
  });
  return result;
}

const calls = [];
const routes = [];
// Kitshn checks the expiry locally. These opaque fixture markers have no signature
// and only the in-process loopback server accepts them.
const marker = (kind, expires) =>
  kind +
  "." +
  Buffer.from(JSON.stringify({ exp: expires })).toString("base64url") +
  ".fixture";
const expires = Math.floor(Date.now() / 1000) + 3600;
const ordinary = marker("ordinary", expires);
const proof = marker("proof", expires);
let session = { kitshn: ordinary, passkey: proof, sessions: null };
let pending;
let server;
try {
  // Inject a disposable LoginStore through Kitshn's CLI I/O interface. This
  // keeps its real session selection and expiry rules off the OS keychain.
  const cliModule = (module) =>
    JSON.stringify(join(source, "kitshn/src/v3", module + ".ts"));
  const entry = join(root, "fixture.ts");
  writeFileSync(
    entry,
    `#!/usr/bin/env node
import {runCli} from ${cliModule("cli")};
import {processIo} from ${cliModule("process-io")};
const io=processIo();
const login={async read(origin) {
  if (origin!==process.env.KITSHN_SERVER) throw Error("Unexpected server");
  return JSON.parse(process.env.TEST_SESSION);
},async write(){throw Error("Unexpected login");}};
if (process.argv[2]!=="op") process.exit(18);
process.exitCode=await runCli(process.argv.slice(2),{...io,login});
io.close();`,
  );
  const kitshn = await Bun.build({ entrypoints: [entry], target: "node" });
  assert(kitshn.success, kitshn.logs.join("\n"));
  symlinkSync(Bun.which("node"), join(root, "node"));
  writeFileSync(join(root, "kitshn"), await kitshn.outputs[0].text(), {
    mode: 0o700,
  });
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const strong = path.startsWith("/op/passkey/");
      const user =
        req.headers.get("cf-access-token") === (strong ? proof : ordinary);
      const memberId = user ? "person" : req.headers.get("cf-access-client-id");
      if (
        !user &&
        (strong ||
          !Object.hasOwn(grants, memberId) ||
          req.headers.get("cf-access-client-secret") !== token)
      )
        return new Response(null, { status: 403 });
      const name = path.split("/").at(-1);
      const input = await req.json();
      routes.push(strong ? "passkey" : "ordinary");
      calls.push(input.key ? name + "." + input.key : name);
      const result = await invoke(
        memberId,
        name,
        input,
        req.headers.get("x-kitshn-request-id"),
        strong,
      );
      if (result.askId) pending = result.askId;
      return Response.json(result);
    },
  });
  async function cli(id, args, input = "", status = 0) {
    calls.length = 0;
    routes.length = 0;
    const child = Bun.spawn([binary, ...args], {
      cwd: root,
      env: {
        HOME: root,
        TMPDIR: root,
        PATH: root,
        KITPASS_CONFIG_DIR: root,
        KITPASS_VAULT: cardId,
        KITSHN_SERVER: server.url.origin,
        ...(id === "person"
          ? { TEST_SESSION: JSON.stringify(session) }
          : { KITSHN_TOKEN: id + ":" + token }),
      },
      stdin: Buffer.from(input),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30000,
    });
    const [code, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    assert.equal(code, status, [id, ...args, err].join(" "));
    assert(!err.includes("fixture-"));
    if (status) assert.equal(out, "");
    return status ? err : out;
  }

  const vault = "Private / Daily";
  const discovery = ["deploy.context", "state.read"];
  const items = [
    ["secret", "API_KEY", "fixture-secret"],
    ["value", "REGION", "fixture-region"],
  ];
  for (const [kind, key, value] of items) {
    assert.equal(
      await cli("owner", ["add-item", kind], "1\n" + key + "\n" + value + "\n"),
      "Item saved.\n",
    );
    const row = getValue(sql, cardId, key);
    assert.equal(row.encrypted, kind === "secret");
    if (row.encrypted) assert(!row.value.includes(value));
    else assert.equal(row.value, value);
  }
  const saved = await cli(
    "owner",
    ["add"],
    "https://site.invalid\nSample\ndemo\nfixture-password\n\n",
  );
  const login = saved.split("\n")[1];
  assert.match(login, /^KITPASS_[A-F0-9]{32}$/);
  assert.equal(saved, "Saved.\n" + login + "\n");
  assert.equal(
    await cli("owner", ["list"]),
    login + "  ·  Sample  https://site.invalid  demo\n",
  );
  assert.equal(await cli("owner", ["get", login]), "fixture-password");
  assert.deepEqual(calls, [
    "state.read",
    "secrets.list",
    "secrets.read." + login,
  ]);

  const sibling = { cardId, key: "ZONE" };
  const hidden = { ...sibling, value: "fixture-hidden", preview: false };
  assert((await invoke("owner", "values.set", hidden)).ok);
  assert.equal(
    (await invoke("reader", "values.read", sibling)).error?.code,
    "refused",
  );
  const api = { cardId, key: "API_KEY" };
  assert.equal(
    (await invoke("names", "secrets.read", api)).error?.code,
    "refused",
  );
  assert.deepEqual(
    (await invoke("reader", "deploy.context", {})).data.stores,
    {},
  );

  // The owner gets an index. The reader's Wire names only two keys.
  // Neither needs secrets.list, which returns readable plain values too.
  const rows =
    "Private / Daily  API_KEY  secret  Copy\nPrivate / Daily  REGION  value  Copy\n";
  const all = rows + "Private / Daily  ZONE  value  Copy\n";
  assert.equal(
    await cli("owner", ["home"]),
    "OWNER · person · Kitshn\nPrivate / Daily  Login vault  Connected\n" + all,
  );
  assert.deepEqual(calls.sort(), discovery);
  assert.equal(
    await cli("reader", ["home"]),
    "READER · person · Kitshn\n" + rows,
  );
  assert.deepEqual(calls.sort(), discovery);
  const namesOnly = ["deploy.context", "secrets.list", "state.read"];
  assert.equal(
    await cli("names", ["home"]),
    "NAMES · person · Kitshn\n" + all.replaceAll("Copy", "View only"),
  );
  assert.deepEqual(calls.sort(), namesOnly);
  const desktop = async (input) =>
    JSON.parse(await cli("person", ["--desktop"], JSON.stringify(input)));
  const initial = await desktop({ action: "start" });
  const person = initial.home.catalog;
  assert.deepEqual(routes, ["ordinary", "ordinary"]);
  const item = person.entries.find((e) => e.key === "API_KEY");
  assert.equal(item.access, "Passkey");
  const read = {
    action: "secret",
    scope: person.scope,
    cardId,
    kind: item.kind,
    access: item.access,
    strong: item.protected,
    secretKey: item.key,
  };
  for (let n = 0; n < 2; n++) {
    assert.equal((await desktop(read)).copy, "fixture-secret");
    assert.deepEqual(routes, ["passkey", "passkey"]);
  }
  assert.equal(
    await cli("person", ["secret", vault, "API_KEY"]),
    "fixture-secret",
  );
  assert.deepEqual(routes, ["ordinary", "ordinary", "passkey", "passkey"]);
  putWire(sql, {
    id: "wire-person-names",
    who: "person",
    targetKind: "card",
    targetId: cardId,
    level: "control",
    ops: ["secrets.list"],
    needsPasskey: false,
    asks: null,
    endsAt: null,
  });
  putWire(sql, {
    id: "wire-all-proof",
    who: "person",
    targetKind: "card",
    targetId: cardId,
    level: "control",
    ops: ["secrets.read.*"],
    needsPasskey: true,
    asks: null,
    endsAt: null,
  });
  const extra = { cardId, key: "EXTRA" };
  assert(
    (
      await invoke("owner", "secrets.set", {
        ...extra,
        value: "fixture-extra",
        preview: false,
      })
    ).ok,
  );
  assert.match(
    await cli("person", ["access", vault]),
    /EXTRA  secret  Passkey/,
  );
  assert.equal(
    await cli("person", ["secret", vault, "EXTRA"]),
    "fixture-extra",
  );
  assert.deepEqual(routes, ["ordinary", "ordinary", "passkey", "passkey"]);
  assert(!calls.includes("secrets.list"));
  assert(
    (await invoke("owner", "secrets.delete", { ...extra, preview: false })).ok,
  );
  session.passkey = marker("proof", 0);
  const expired = await desktop(read);
  assert.equal(expired.auth, "passkey");
  assert(!expired.lock && !expired.copy);
  assert.deepEqual(routes, []);
  assert.match(
    await cli("person", ["secret", vault, "API_KEY"], "", 1),
    /kitshn login --passkey/,
  );
  assert.deepEqual(routes, ["ordinary", "ordinary"]);
  const resume = await desktop({
    action: "home",
    viewer: initial.home.viewer,
    strong: true,
    resume: true,
  });
  assert.equal(resume.home.account.strong, false);
  assert.deepEqual(routes, ["ordinary", "ordinary"]);
  assert.equal(
    await cli("person", ["value", vault, "REGION"]),
    "fixture-region",
  );
  assert(routes.every((route) => route === "ordinary"));
  session.kitshn = marker("ordinary", 0);
  assert.equal((await desktop({ action: "home" })).auth, "login");
  assert.equal(
    (await desktop({ action: "home", strong: true })).auth,
    "passkey",
  );
  assert.deepEqual(routes, []);
  assert.equal(await cli("viewer", ["access"]), vault + "  View only\n");
  assert.deepEqual(calls.sort(), discovery);
  assert.equal(await cli("contact", ["access"]), vault + "  Load names\n");
  assert.deepEqual(calls.sort(), discovery);
  assert.equal(
    await cli("contact", ["access", vault]),
    "API_KEY  secret  Copy\nREGION  value  Copy\nZONE  value  Copy\n",
  );
  assert.equal(calls.at(-1), "secrets.list");
  assert.match(
    await cli("limited", ["access", vault]),
    /API_KEY  secret  View only/,
  );
  assert.match(
    await cli("limited", ["wire-request", vault, "API_KEY", "secret"]),
    /secrets.read.API_KEY only/,
  );
  assert.deepEqual(calls.sort(), discovery);
  assert.match(
    await cli("limited", ["wire-request", vault, "ZONE", "value"]),
    /values.read.ZONE only/,
  );
  assert.deepEqual(calls.sort(), discovery);
  assert.match(
    await cli("approval", ["access", vault]),
    /API_KEY  secret  Ask/,
  );
  pending = undefined;
  const named = ["secret", vault, "API_KEY"];
  assert.match(
    await cli("approval", named, "", 1),
    /Waiting for Kitshn approval/,
  );
  assert(pending && !calls.includes("secrets.list"));
  assert(
    (
      await invoke("owner", "ask.answer", {
        askId: pending,
        answer: "approve",
        duration: "once",
        targetScope: "card",
        opScope: "op",
      })
    ).ok,
  );
  assert.equal(await cli("approval", named), "fixture-secret");
  assert(!calls.includes("secrets.list"));
  assert.match(
    await cli("approval", named, "", 1),
    /Waiting for Kitshn approval/,
  );
  for (const [kind, key, value] of items) {
    const args = [kind, vault, key];
    pending = undefined;
    assert.match(await cli("ask", args, "", 1), /Waiting for Kitshn approval/);
    assert(pending);
    const approved = await invoke("owner", "ask.answer", {
      askId: pending,
      answer: "approve",
      duration: "once",
      targetScope: "card",
      opScope: "op",
    });
    assert(approved.ok, approved.error?.message);
    await cli("ask", ["home"]);
    assert.deepEqual(calls.sort(), discovery);
    assert.equal(await cli("ask", args), value);
    assert.equal(calls.filter((c) => c === kind + "s.read." + key).length, 1);
    assert.match(await cli("ask", args, "", 1), /Waiting for Kitshn approval/);
  }

  for (const [kind, key, value] of items) {
    assert.equal(await cli("reader", [kind, vault, key]), value);
    assert.deepEqual(
      calls.sort(),
      [...discovery, kind + "s.read." + key].sort(),
    );
    const other = kind === "secret" ? "value" : "secret";
    assert.equal(
      await cli("owner", [other, vault, key], "", 1),
      "Choose a visible Kitshn item.\n",
    );
    assert.deepEqual(calls.sort(), discovery);
    assert.equal(
      await cli("names", [kind, vault, key], "", 1),
      "View only. Copy a Wire request for the card owner first.\n",
    );
    assert.deepEqual(calls.sort(), namesOnly);
    const multiline = "  first line \n\n second line  \nlast line";
    assert.equal(
      await cli("owner", ["update-item", vault, key], multiline + "\n"),
      "Item saved.\n",
    );
    assert.equal(await cli("reader", [kind, vault, key]), multiline);
    const extraKey = "MULTILINE_" + key;
    assert.equal(
      await cli(
        "owner",
        ["add-item", kind],
        "1\n" + extraKey + "\n" + multiline + "\n",
      ),
      "Item saved.\n",
    );
    assert.equal(await cli("owner", [kind, vault, extraKey]), multiline);
    assert.equal(
      await cli("owner", ["delete-item", vault, extraKey], "delete\n"),
      "Item deleted.\n",
    );
    assert.equal(
      await cli("owner", ["update-item", vault, key], value + "-new\n"),
      "Item saved.\n",
    );
    assert.equal(await cli("reader", [kind, vault, key]), value + "-new");
    assert.equal(
      await cli("owner", ["delete-item", vault, key], "delete\n"),
      "Item deleted.\n",
    );
    assert.equal(getValue(sql, cardId, key), null);
  }
  console.log(
    "Kitshn store discovery, Wire permissions, one-time Asks, typed reads and writes, session reuse and expiry passed.",
  );
} finally {
  await server?.stop(true);
  db.close();
  rmSync(root, { recursive: true, force: true });
}
