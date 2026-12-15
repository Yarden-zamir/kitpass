// After npm run build, set KITSHN_SOURCE to a Kitshn checkout with its dependencies.
// bun --no-env-file --no-install tests/kitshn-stores.mjs
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

assert(
  process.env.KITSHN_SOURCE,
  "Set KITSHN_SOURCE to a trusted Kitshn checkout.",
);
const source = resolve(process.env.KITSHN_SOURCE, "packages");
const edge = (name) => import(join(source, "edge/src/v3", name + ".ts"));
const { migrateV3 } = await edge("db/schema");
const { putCard, putMember, putWire, deleteWire, getValue } =
  await edge("db/store");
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
for (const id of Object.keys(grants)) {
  putMember(sql, {
    id,
    kind: "leaf",
    verifier: "person",
    externalId: id + "@example.invalid",
    body: { name: id.toUpperCase() },
  });
}

function seedVault() {
  putCard(
    sql,
    card(cardId, {
      name: "Daily",
      capabilities: { values_meta: { allowInPreviews: false } },
    }),
  );
  for (const [id, ops] of Object.entries(grants)) {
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
}

const root = mkdtempSync(join(tmpdir(), "kitpass-stores-"));
const binary = resolve("dist/kitpass");
const unexpectedLogin = join(root, "unexpected-login");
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
let proofMember = "person";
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
import {writeFileSync} from "node:fs";
import {runCli} from ${cliModule("cli")};
import {processIo} from ${cliModule("process-io")};
const io=processIo();
function refuseLogin() { writeFileSync(${JSON.stringify(unexpectedLogin)}, ""); process.exit(18); }
const login={async read(origin) {
  if (origin!==process.env.KITSHN_SERVER) throw Error("Unexpected server");
  return JSON.parse(process.env.TEST_SESSION);
},write:refuseLogin};
if (process.argv[2]!=="op") refuseLogin();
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
      const memberId = user
        ? strong
          ? proofMember
          : "person"
        : req.headers.get("cf-access-client-id");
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
  let connected = false;
  async function run(id, args, input = "", status = 0) {
    calls.length = 0;
    routes.length = 0;
    const child = Bun.spawn([binary, ...args], {
      cwd: root,
      env: {
        HOME: root,
        TMPDIR: root,
        PATH: root,
        KITPASS_CONFIG_DIR: root,
        ...(connected ? { KITPASS_VAULT: cardId } : {}),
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
    assert(!existsSync(unexpectedLogin), "Kitpass attempted a login");
    assert.equal(code, status, [id, ...args, err].join(" "));
    assert(!err.includes("fixture-"));
    if (status) assert.equal(out, "");
    return { out, err };
  }
  async function cli(id, args, input, status) {
    const { out, err } = await run(id, args, input, status);
    return status ? err : out;
  }

  const desktop = async (input) =>
    JSON.parse(await cli("person", ["--desktop"], JSON.stringify(input)));
  const vault = "Private / Daily";
  const discovery = ["deploy.context", "state.read"];
  const items = [
    ["secret", "API_KEY", "fixture-secret"],
    ["value", "REGION", "fixture-region"],
  ];
  function assertDiscovery(...phases) {
    // Either lookup can finish first. Only the map and name index belong here.
    assert.deepEqual(
      routes,
      phases.flatMap((route) => [route, route]),
    );
    for (const i of phases.keys())
      assert.deepEqual(calls.slice(i * 2, i * 2 + 2).sort(), discovery);
    assert.equal(pending, undefined);
  }
  function assertSelected(operation, route) {
    assert(
      calls.some((name, i) => name === "state.read" && routes[i] === route),
    );
    assert.deepEqual(
      calls.filter((call) => !discovery.includes(call)),
      [operation],
    );
    assert.equal(calls.at(-1), operation);
    assert.equal(routes.at(-1), route);
  }
  function assertUnlockHint(text) {
    assert.equal(text.match(/kitshn login --passkey/g)?.length, 1, text);
    assert.doesNotMatch(
      text,
      /No (named |visible |cards need|items yet)|  Passkey|fixture-/,
    );
  }

  // Only the top Room grants access. These cards have no values_meta or
  // direct Wires. The empty card must not turn into another passkey prompt.
  putCard(sql, card("app", { name: "Project" }));
  putCard(sql, card("archive", { name: "Archive" }));
  const roomWire = {
    id: "wire-room",
    who: "person",
    targetKind: "room",
    targetId: "kitshn",
    level: "control",
    ops: null,
    needsPasskey: true,
    asks: null,
    endsAt: null,
  };
  putWire(sql, roomWire);
  for (const [kind, key, value] of items) {
    const saved = await invoke(
      "person",
      kind + "s.set",
      {
        cardId: "app",
        key,
        value,
        preview: false,
      },
      undefined,
      true,
    );
    assert(saved.ok, saved.error?.message);
  }
  assert.deepEqual(
    (await invoke("person", "deploy.context", {})).data.stores,
    {},
  );
  for (const action of ["start", "home", "catalog"]) {
    const response = await desktop({ action });
    const { catalog } = response.home ?? response;
    assert.deepEqual(
      catalog.entries.map((e) => [
        e.cardId,
        e.kind,
        e.key,
        e.access,
        e.protected,
      ]),
      items.map(([kind, key]) => ["app", kind, key, "Copy", true]),
    );
    assert.equal(catalog.member, "person");
    assert.equal(catalog.strong, true);
    if (action !== "catalog") {
      assert.equal(response.home.account.strong, true);
      assert(!response.home.unlock);
    }
    assert.deepEqual(catalog.requests, []);
    assert(!JSON.stringify(response).includes("fixture-"));
    assertDiscovery("ordinary", "passkey");
  }
  const listings = {
    home: "PERSON · person · Kitshn · Passkey\nPrivate / Project  API_KEY  secret  Copy\nPrivate / Project  REGION  value  Copy\n",
    secrets: "Private / Project  API_KEY  Copy\n",
    values: "Private / Project  REGION  Copy\n",
    access: "No cards need a listing request.\n",
  };
  for (const [command, expected] of Object.entries(listings)) {
    assert.deepEqual(await run("person", [command]), {
      out: expected,
      err: "",
    });
    assertDiscovery("ordinary", "passkey");
  }

  // The passkey session must belong to the ordinary caller before we list names.
  proofMember = "reader";
  for (const options of [{}, { strong: true, resume: true }]) {
    const changed = await desktop({ action: "home", ...options });
    assert.match(changed.error, /account changed/i);
    assert(!changed.home);
    assert.deepEqual(
      calls.filter((_, i) => routes[i] === "passkey"),
      ["state.read"],
    );
  }
  proofMember = "person";

  session.passkey = marker("proof", 0);
  for (const action of ["start", "home", "catalog"]) {
    const response = await desktop({ action });
    const { catalog } = response.home ?? response;
    assert.equal(catalog.strong, false);
    assert.equal((response.home ?? catalog).unlock, true);
    assert.deepEqual(catalog.entries, []);
    assert.deepEqual(catalog.requests, []);
    assertDiscovery("ordinary");
  }
  for (const command of Object.keys(listings)) {
    const { out, err } = await run("person", [command]);
    const text = out + err;
    assertUnlockHint(text);
    assert.doesNotMatch(text, /Project|Archive|API_KEY|REGION/);
    assertDiscovery("ordinary");
    assert.match(
      await cli("person", [command, "--passkey"], "", 1),
      /kitshn login --passkey/,
    );
    assert.deepEqual(routes, []);
  }

  // A separate ordinary Wire still works while the Room needs fresh proof.
  putWire(sql, {
    ...roomWire,
    id: "wire-region",
    targetKind: "card",
    targetId: "app",
    ops: grants.person,
    needsPasskey: false,
  });
  const mixed = (await desktop({ action: "home" })).home;
  assert.equal(mixed.unlock, true);
  assert.deepEqual(mixed.catalog.requests, []);
  assert.deepEqual(
    mixed.catalog.entries.map((e) => [e.key, e.access, e.protected]),
    [["REGION", "Copy", false]],
  );
  assertDiscovery("ordinary");
  const ordinaryValues = await run("person", ["values"]);
  assert.equal(ordinaryValues.out, listings.values);
  assertUnlockHint(ordinaryValues.err);
  assertDiscovery("ordinary");
  assert.equal(
    await cli("person", ["value", "Private / Project", "REGION"]),
    "fixture-region",
  );
  assertSelected("values.read.REGION", "ordinary");
  session.passkey = proof;
  // Discovering a protected item elsewhere must not give ordinary actions
  // a new passkey dependency. An explicit --passkey still applies.
  for (const required of [false, true]) {
    assert.equal(
      await cli("person", [
        "value",
        "Private / Project",
        "REGION",
        ...(required ? ["--passkey"] : []),
      ]),
      "fixture-region",
    );
    assertSelected("values.read.REGION", required ? "passkey" : "ordinary");
  }
  deleteWire(sql, roomWire.id);
  assert.equal(
    await cli("person", ["home"]),
    "PERSON · person · Kitshn\nPrivate / Project  REGION  value  Copy\n",
  );
  assertDiscovery("ordinary");

  // An empty wildcard list produces a normal Kitshn refusal. It must not
  // be mistaken for a failed passkey check or hide another card.
  putWire(sql, {
    ...roomWire,
    id: "wire-empty",
    targetKind: "card",
    targetId: "archive",
    ops: ["secrets.read.*"],
  });
  const withEmpty = (await desktop({ action: "home" })).home;
  assert.deepEqual(
    withEmpty.catalog.entries.map((e) => e.key),
    ["REGION"],
  );
  assert.equal(withEmpty.account.strong, true);
  assert.equal(withEmpty.notice, "");
  assert.equal(calls.at(-1), "secrets.list");
  assert.equal(routes.at(-1), "passkey");
  deleteWire(sql, "wire-empty");
  deleteWire(sql, "wire-region");
  const projectWire = { ...roomWire, targetKind: "card", targetId: "app" };
  const ordinarySecrets = {
    ...projectWire,
    id: "wire-secrets",
    ops: ["secrets.read.*"],
    needsPasskey: false,
  };
  putWire(sql, ordinarySecrets);
  putWire(sql, { ...projectWire, id: "wire-values", ops: ["values.read.*"] });
  // Using the protected list would also read REGION. Keep ordinary secret
  // names on initial discovery and on a passkey refresh, even without an index.
  const names = (await desktop({ action: "home" })).home;
  for (const attempt of [false, true]) {
    const page = attempt
      ? (
          await desktop({
            action: "home",
            viewer: names.viewer,
            strong: true,
            resume: true,
          })
        ).home
      : names;
    assert.equal(page.account.strong, true);
    assert.deepEqual(
      page.catalog.entries.map((e) => [e.key, e.access, e.protected]),
      [["API_KEY", "Copy", false]],
    );
    assert.deepEqual(
      page.catalog.requests.map((r) => [r.card, r.access]),
      [["Project", "Load names"]],
    );
    assert.equal(calls.at(-1), "secrets.list");
    assert.equal(routes.at(-1), "ordinary");
    assert.deepEqual(
      calls.filter((op) => !discovery.includes(op)),
      ["secrets.list"],
    );
    assert(!JSON.stringify(page).includes("fixture-"));
  }
  assert.equal(
    await cli("person", ["access", "Project"]),
    "API_KEY  secret  Copy\nREGION  value  Copy\n",
  );
  assert.equal(calls.at(-1), "secrets.list");
  assert.equal(routes.at(-1), "passkey");
  deleteWire(sql, "wire-values");
  putWire(sql, {
    ...projectWire,
    id: "wire-plain",
    ops: ["values.read.*"],
    needsPasskey: false,
  });
  putWire(sql, {
    ...projectWire,
    id: "wire-index",
    level: "view",
    ops: ["deploy.context"],
  });
  const indexed = (await desktop({ action: "home" })).home;
  assert.deepEqual(
    indexed.catalog.entries.map((e) => e.key),
    ["API_KEY", "REGION"],
  );
  assert.deepEqual(indexed.catalog.requests, []);
  assertDiscovery("ordinary", "passkey");
  session.passkey = marker("proof", 0);
  const noIndex = (await desktop({ action: "home" })).home;
  assert(noIndex.unlock);
  assert.equal(noIndex.catalog.requests[0].access, "Load names");
  assertDiscovery("ordinary");
  for (const id of ["wire-index", "wire-plain", "wire-secrets"])
    deleteWire(sql, id);
  session.passkey = proof;
  // An approval-only list cannot unlock names or create an approval during browsing.
  putWire(sql, {
    ...projectWire,
    id: "wire-list-ask",
    ops: ["secrets.list"],
    asks: "owner",
  });
  const noList = (await desktop({ action: "home" })).home;
  assert.equal(noList.unlock, false);
  assert(!noList.account.strong);
  assertDiscovery("ordinary");
  deleteWire(sql, "wire-list-ask");
  seedVault();
  connected = true;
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
  const initial = await desktop({ action: "start" });
  const person = initial.home.catalog;
  assertDiscovery("ordinary", "passkey");
  const item = person.entries.find((e) => e.key === "API_KEY");
  assert.equal(item.access, "Copy");
  assert.equal(item.protected, true);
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
    assert.deepEqual(calls, ["state.read", "secrets.read.API_KEY"]);
    assert.deepEqual(routes, ["passkey", "passkey"]);
  }
  assert.equal(
    await cli("person", ["secret", vault, "API_KEY"]),
    "fixture-secret",
  );
  assertSelected("secrets.read.API_KEY", "passkey");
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
  assert.match(await cli("person", ["access", vault]), /EXTRA  secret  Copy/);
  assert.equal(
    await cli("person", ["secret", vault, "EXTRA"]),
    "fixture-extra",
  );
  assertSelected("secrets.read.EXTRA", "passkey");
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
