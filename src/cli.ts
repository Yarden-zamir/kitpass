import { home } from "./home";
import { LoginRequired } from "./native";
import { signIn } from "./auth";
import { catalog, useSecret } from "./catalog";
import { managed, daemon } from "./native";
import {
  snapshot,
  commitManaged,
  imported,
  loginId,
  exportManaged,
  restoreManaged,
  stopRestore,
  current as checkCurrent,
} from "./managed";
import { update } from "./kitshn";
import { version } from "../package.json";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { writeFile, readFile, stat } from "node:fs/promises";
import {
  site,
  check,
  Problem,
  generate,
  login,
  merge,
  message,
  preview,
  search,
  fileLimit,
  type Login,
} from "./model";
import {
  create,
  managedBackupLimit,
  createDevice,
  unlock,
  save,
  backup,
  type Envelope,
} from "./vault";
import { desktop } from "./desktop";
import { install, chromeHost } from "./chrome-host";
import {
  directory,
  shared,
  share,
  revoke,
  removeShared,
  requestStatus,
  vaults,
  selectedVault,
  keyAction,
} from "./sharing";
import { connection, configure, trust, openDevice } from "./native";

const help = `Kitpass · encrypted logins for Kitshn

  kitpass home                 Show vaults and secret names for your current Member
  kitpass chrome EXTENSION_ID [--secrets]  Link Chrome, optionally across cards
  kitpass secrets [--passkey]  List visible Kitshn secrets and access
  kitpass secret "Room / Card" KEY [--passkey]  Pipe one secret or start a Kitshn Ask
  kitpass wire-request "Room / Card" [KEY] [--passkey]  Draft a request for the owner
  kitpass vaults [--passkey]   Find private Kitshn vaults and shared logins
  kitpass connect [--passkey]  Choose a login vault by Room and name
  kitpass connect-site CARD [SHARES] [--passkey]  Use independent encryption
  kitpass restore FILE          Restore a Kitshn backup to its empty vault
  kitpass stop-restore          Stop an interrupted restore and keep saved entries
  kitpass request ID            Show an Ask and its Kitshn review page
  kitpass test KEY              Start the key’s configured test Action
  kitpass rotate KEY            Start the key’s configured rotation Action
  kitpass shares                Show shared keys, direct Wires and requests
  kitpass share ID              Give timed access to one saved login
  kitpass shared KEY            Pipe one shared password after a fresh Kitshn read
  kitpass revoke WIRE           Withdraw one direct login Wire
  kitpass unshare KEY           Delete a shared copy after revocation
  kitpass init KEYFILE          Independent mode only. Create a device vault
  kitpass link                  Trust this device with a recovery key
  kitpass rekey KEYFILE         Rotate keys and trust only this device
  kitpass init-password KEYFILE Create a password vault instead
  kitpass list                  List titles, origins and IDs
  kitpass search                Prompt for a search term
  kitpass add                   Add a login
  kitpass edit ID               Update a login
  kitpass favorite ID           Toggle a favorite
  kitpass get ID                Pipe the password to another program
  kitpass remove ID             Delete after confirmation
  kitpass generate [LENGTH]     Pipe a random password to another program
  kitpass import CSV            Preview, then skip or update duplicates
  kitpass backup FILE           Save an encrypted snapshot
  kitpass restore FILE KEYFILE  Restore to a new device vault and save its new key
  kitpass passwd KEYFILE        Change password and recovery key
  kitpass recover KEYFILE       Reset with the old recovery key

Kitshn vaults need no init, password or recovery file. Use KITPASS_VAULT to override the saved vault.
Key files, link, passwd, recover and rekey apply only to independently encrypted site vaults.
All prompts hide input. Keep key files offline. Use new paths for output.`;

const [cmd, arg, ...extra] = process.argv.slice(2);
let reader: ReturnType<typeof createInterface> | undefined;
let lines: AsyncIterator<string> | undefined;
async function prompt(label: string) {
  process.stderr.write(label + " ");
  if (!lines) {
    reader = createInterface({
      input: process.stdin,
      output: new Writable({
        write(_chunk, _encoding, done) {
          done();
        },
      }),
      terminal: !!process.stdin.isTTY,
      historySize: 0,
    });
    reader.on("SIGINT", () => reader?.close());
    lines = reader[Symbol.asyncIterator]();
  }
  const line = await lines.next();
  process.stderr.write("\n");
  check(!line.done, "Cancelled.");
  return line.value as string;
}
function output(secret: string) {
  check(
    !process.stdout.isTTY,
    "Pipe the result to a password field or clipboard tool.",
  );
  process.stdout.write(secret);
}
async function file() {
  const limit = managed && cmd === "restore" ? managedBackupLimit : fileLimit;
  check(
    arg && (await stat(arg)).size <= limit,
    "Choose a file up to " + limit / 1024 / 1024 + " MiB.",
  );
  return readFile(arg, "utf8");
}
async function protect(data: string, path = arg) {
  check(path, "Choose a new output path.");
  try {
    await writeFile(path, data, { mode: 0o600, flag: "wx" });
  } catch {
    throw new Problem("Choose a new, writable output path.");
  }
}
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, "");
async function main() {
  if (cmd === "--version") return console.log(version);
  if (cmd?.startsWith("chrome-extension://")) return await chromeHost(cmd);
  if (
    cmd === "chrome" &&
    arg &&
    (!extra.length || (extra.length === 1 && extra[0] === "--secrets"))
  ) {
    install(arg, extra.length === 1);
    return console.log("Linked the Kitpass extension.");
  }
  if (cmd === "--sign-in") {
    check(
      !process.stdin.isTTY && !process.stdout.isTTY,
      "Start sign-in in Kitpass.",
    );
    const send = (value: object) =>
      process.stdout.write(JSON.stringify(value) + "\n");
    try {
      send(await signIn(arg === "--passkey", (code) => send({ code })));
    } catch (error) {
      send({ error: message(error) });
    }
    return;
  }
  if (cmd === "--desktop") {
    try {
      process.stdout.write(JSON.stringify(await desktop()));
    } catch (error) {
      process.stdout.write(
        JSON.stringify({
          error: message(error),
          auth: error instanceof LoginRequired ? error.method : undefined,
        }),
      );
    }
    return;
  }
  if (
    (!cmd && process.stdout.isTTY && !daemon && !process.env.KITPASS_URL) ||
    cmd === "home"
  ) {
    check(!arg || arg === "--passkey", "Use kitpass home [--passkey].");
    const page = home(arg === "--passkey");
    console.log(
      clean(
        [page.account.name, page.account.kind, page.account.zone].join(" · "),
      ),
    );
    for (const v of page.vaults)
      console.log(
        clean(
          [
            v.room + " / " + v.name,
            v.owner ? "Login vault" : "Shared logins",
            v.protected ? "Passkey" : v.connected ? "Connected" : "Available",
          ].join("  "),
        ),
      );
    for (const item of page.catalog?.entries ?? [])
      console.log(
        clean(
          [item.room + " / " + item.card, item.key || "—", item.access].join(
            "  ",
          ),
        ),
      );
    if (page.notice) console.error(page.notice);
    if (!page.vaults.length && !page.catalog?.entries.length)
      console.log("No visible vaults or secrets. Check your Kitshn Wires.");
    return;
  }
  if (!cmd || ["help", "-h", "--help"].includes(cmd)) return console.log(help);
  if (cmd === "secrets" || cmd === "secret" || cmd === "wire-request") {
    const args = process.argv.slice(3);
    const strong = args.at(-1) === "--passkey";
    if (strong) args.pop();
    if (cmd === "secrets") {
      check(!args.length, "Use kitpass secrets [--passkey].");
      const list = catalog(strong);
      if (!list.entries.length)
        console.log(
          "No visible Kitshn secrets. Check the signed-in Member and Wires.",
        );
      for (const row of list.entries)
        console.log(
          [row.room + " / " + row.card, row.key || "—", row.access]
            .map(clean)
            .join("  "),
        );
      return;
    }
    const request = cmd === "wire-request";
    check(
      args.length === 2 || (request && args.length === 1),
      "Select a card and key from kitpass secrets.",
    );
    check(
      request || !process.stdout.isTTY,
      "Pipe the secret to a trusted tool.",
    );
    const list = catalog(strong);
    const matching = new Set(
      list.entries
        .filter((row) =>
          [row.cardId, row.card, row.room + " / " + row.card].includes(args[0]),
        )
        .map((row) => row.cardId),
    );
    check(
      matching.size === 1,
      "Choose one visible card by name or Room / Card.",
    );
    const result = useSecret(list, [...matching][0], args[1] ?? "", request);
    if (result.notice) throw new Problem(result.notice);
    check(typeof result.copy === "string", "No result.");
    if (request) return console.log(clean(result.copy));
    return output(result.copy);
  }
  if (cmd === "vaults" && !extra.length && (!arg || arg === "--passkey")) {
    for (const card of vaults(arg ? true : undefined))
      console.log(
        process.stdout.isTTY
          ? clean(card.room + " / " + card.name)
          : [card.id, card.room, card.name].map(clean).join("  "),
      );
    return;
  }
  if (cmd === "connect" || cmd === "connect-site") {
    const args = process.argv.slice(3);
    const strong = args.at(-1) === "--passkey";
    if (strong) args.pop();
    if (cmd === "connect" && !args.length) {
      const choices = vaults(strong);
      check(
        choices.length,
        "No eligible login vaults. Use kitpass secrets to browse cards.",
      );
      for (const [i, card] of choices.entries())
        process.stderr.write(
          clean(i + 1 + ". " + card.room + " / " + card.name) + "\n",
        );
      const n = Number(await prompt("Choose a vault number"));
      check(
        Number.isSafeInteger(n) && choices[n - 1],
        "Choose a listed vault.",
      );
      args.push(selectedVault(choices[n - 1].choice, strong));
    }
    check(
      args.length === 1 || (cmd === "connect-site" && args.length === 2),
      "Use kitpass connect [--passkey].",
    );
    configure(args[0], args[1], strong, cmd === "connect-site");
    return console.log("Saved the Kitshn connection. Restart the app.");
  }
  if (cmd === "request" && arg && !extra.length)
    return console.log(JSON.stringify(requestStatus(arg)));
  if ((cmd === "test" || cmd === "rotate") && arg && !extra.length) {
    const list = directory();
    const action = list.entries.find((e) => e.key === arg)?.[cmd];
    check(action, "No matching Kitshn Action.");
    check(
      (await prompt(
        "Type " +
          cmd +
          " to start " +
          clean(action) +
          " on " +
          clean(list.name),
      )) === cmd,
      "Cancelled.",
    );
    return console.log(keyAction(arg, cmd, action));
  }
  if (cmd === "shares" && !arg)
    return console.log(JSON.stringify(directory(), null, 2));
  if (cmd === "shared" && arg && !extra.length) {
    check(!process.stdout.isTTY, "Pipe the shared password to a trusted tool.");
    return output(shared(arg).password);
  }
  if ((cmd === "revoke" || cmd === "unshare") && arg && !extra.length) {
    if (cmd === "revoke") revoke(arg);
    else {
      check(
        (await prompt("Type delete to remove the shared copy")) === "delete",
        "Cancelled.",
      );
      removeShared(arg);
    }
    return console.log("Done. Other grants and copies can remain.");
  }
  if (cmd === "stop-restore" && managed && !arg) {
    stopRestore(snapshot());
    return console.log("Restore stopped. Already restored logins remain.");
  }
  const required = [
    "share",
    "edit",
    "favorite",
    "get",
    "remove",
    "import",
    "backup",
    "restore",
    "init",
    "init-password",
    "rekey",
    "passwd",
    "recover",
  ];
  check(
    (cmd === "restore" && !managed
      ? extra.length === 1 && !!extra[0]
      : !extra.length) &&
      (required.includes(cmd)
        ? !!arg
        : cmd === "generate" ||
          (!arg && ["add", "list", "search", "link"].includes(cmd))),
    "Check arguments with kitpass help.",
  );
  if (cmd === "generate") return output(generate(arg ? Number(arg) : 24));
  if (managed) {
    check(
      !["link", "init", "init-password", "rekey", "recover", "passwd"].includes(
        cmd,
      ),
      "Kitshn controls this vault. Use kitpass list to open it.",
    );
    const state = snapshot();
    if (cmd === "backup")
      return protect(JSON.stringify(await exportManaged(state)));
    if (cmd === "restore") {
      await restoreManaged(state, await file());
      return console.log("Restored.");
    }
    check(state.owner, "Use kitpass shares to see logins shared with you.");
    return manage(
      state.items,
      async (next) => {
        commitManaged(state, cmd === "import" ? imported(state, next) : next);
        console.log("Saved.");
      },
      state.stamp,
    );
  }
  check(daemon || process.env.KITPASS_URL, "Run kitpass connect first.");
  const sync = connection();
  const previous = await sync();
  const { box } = previous;
  const put = async (value: Envelope) => {
    await update(sync, previous, value);
    console.log("Saved.");
  };
  async function reset(items: Login[]) {
    if (cmd !== "init-password" && cmd !== "passwd") {
      const { vault, code } = await createDevice(items);
      await protect(code + "\n", cmd === "restore" ? extra[0] : arg);
      await trust(vault);
      return put(vault.box);
    }
    const pass = await prompt("New master password (14+ characters)");
    check(
      pass === (await prompt("Repeat master password")),
      "Passwords differ.",
    );
    const { vault, code } = await create(pass, items);
    await protect(code + "\n");
    await put(vault.box);
  }
  if (["init", "init-password", "restore"].includes(cmd)) {
    check(!box, "A vault already exists.");
    if (cmd !== "restore") return reset([]);
    const snapshot = backup(await file());
    if (snapshot.format === 2) {
      const restored = await unlock(
        snapshot,
        await prompt("Backup recovery key"),
        "recovery",
      );
      return reset(restored.items);
    }
    const mode = await prompt(
      "Type recovery to use a recovery key, or press Enter for a password.",
    );
    const restored = await unlock(
      snapshot,
      await prompt("Backup password or key"),
      mode === "recovery" ? "recovery" : "master",
    );
    return reset(restored.items);
  }
  check(box, "No vault. Use kitpass init KEYFILE.");
  if (cmd === "backup") return protect(JSON.stringify(box));
  if (cmd === "link") {
    check(
      box.format === 2,
      "Use rekey to switch this password vault to a device key.",
    );
    await trust(await unlock(box, await prompt("Recovery key"), "recovery"));
    return console.log("Device linked.");
  }
  const vault =
    cmd === "recover"
      ? await unlock(box, await prompt("Recovery key"), "recovery")
      : box.format === 2
        ? await openDevice(box)
        : await unlock(box, await prompt("Master password"));
  const items = vault.items;
  const commit = async (next: Login[]) => put((await save(vault, next)).box);
  if (["passwd", "recover", "rekey"].includes(cmd)) return reset(items);
  return manage(items, commit);
}
async function manage(
  items: Login[],
  commit: (next: Login[]) => Promise<void>,
  stamp?: string,
) {
  if (cmd === "list" || cmd === "search") {
    for (const e of search(
      items,
      cmd === "list" ? "" : await prompt("Search"),
    )) {
      console.log(
        clean(
          [e.id, e.favorite ? "★" : "·", e.name, e.origin, e.username].join(
            "  ",
          ),
        ),
      );
    }
    return;
  }
  if (cmd === "import") {
    const plan = preview(await file(), items);
    console.log(
      `${plan.additions.length} new, ${plan.updates.length} changed, ${plan.same.length} identical, ${plan.repeated.length} repeated, ${plan.invalid.length} invalid`,
    );
    for (const e of [...plan.additions, ...plan.updates])
      console.log(
        clean(
          [
            plan.updates.includes(e) ? "Update" : "Add",
            e.origin,
            e.username,
          ].join("  "),
        ),
      );
    const answer = await prompt(
      "Type add for new entries only or update to include changes.",
    );
    check(answer === "add" || answer === "update", "Cancelled.");
    if (plan.additions.length || (answer === "update" && plan.updates.length))
      await commit(merge(items, plan, answer === "update"));
    return;
  }
  const current = items.find((i) => i.id === arg);
  check(current || cmd === "add", "No login with that ID.");
  if (cmd === "share") {
    const list = directory();
    for (const member of list.members)
      console.error(clean(member.name + " · " + member.id));
    console.error(
      (managed
        ? "This Wire covers this login and future edits in "
        : "Kitshn will hold a separate copy in ") +
        clean(list.name) +
        ". Other readers of the store can access it.",
    );
    for (const reader of list.readers)
      console.error(
        clean(reader.name + " via " + reader.source + " · " + reader.lifetime),
      );
    const who = await prompt("Member ID");
    const duration = await prompt("Duration (15m, 1h or 24h)");
    const approver = await prompt("Approver ID (Enter for none)");
    if (approver)
      console.error(
        "Approvers can grant separate access that lasts longer or covers more keys. This timer applies only to your Wire.",
      );
    const proof = await prompt("Require a passkey? (yes or no)");
    check(proof === "yes" || proof === "no", "Choose yes or no.");
    check(
      (await prompt(
        "Type share to grant " + clean(who) + " access for " + clean(duration),
      )) === "share",
      "Cancelled.",
    );
    if (stamp)
      check(
        !checkCurrent(stamp).restore,
        "Finish the interrupted restore before sharing.",
      );
    return console.log(
      JSON.stringify(
        share(current!, {
          review: list.review,
          who,
          duration,
          passkey: proof === "yes",
          approver,
        }),
      ),
    );
  }
  if (cmd === "get") return output(current!.password);
  if (cmd === "remove") {
    check(
      (await prompt("Type delete to remove " + clean(current!.name))) ===
        "delete",
      "Cancelled.",
    );
    return commit(items.filter((e) => e !== current));
  }
  if (cmd === "favorite")
    return commit(
      items.map((e) => (e === current ? { ...e, favorite: !e.favorite } : e)),
    );
  if (current)
    console.error(
      "Enter keeps the current field. Type - to clear the username or note.",
    );
  const origin = site((await prompt("Website URL")) || current?.origin || "");
  const name =
    (await prompt("Title")) || current?.name || new URL(origin).hostname;
  const username = (await prompt("Username")) || current?.username || "";
  const password =
    (await prompt(current ? "Password" : "Password (Enter generates one)")) ||
    current?.password ||
    generate();
  const note = (await prompt("Note")) || current?.note || "";
  const entry = login({
    id: current?.id ?? (managed ? loginId() : crypto.randomUUID()),
    name,
    origin,
    username: username === "-" ? "" : username,
    password,
    note: note === "-" ? "" : note,
    favorite: current?.favorite ?? false,
  });
  await commit([...items.filter((e) => e !== current), entry]);
  console.log(entry.id);
}
try {
  await main();
} catch (error) {
  console.error(message(error));
  if (error instanceof LoginRequired)
    console.error(
      error.method === "passkey"
        ? "Run kitshn login --passkey."
        : "Run kitshn login.",
    );
  process.exitCode = 1;
} finally {
  reader?.close();
}
