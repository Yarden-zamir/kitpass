import { home } from "./home";
import { LoginRequired, usePasskey } from "./native";
import { signIn } from "./auth";
import { browse, catalog, useItem, writeItem } from "./catalog";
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
  readLogin,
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
  visibleVaults,
  selectedVault,
  keyAction,
} from "./sharing";
import { connection, configure, trust, openDevice } from "./native";

const help = `Kitpass · logins, secrets and values for Kitshn

Everyday:
  kitpass home [--passkey]     Show named items and available login vaults
  kitpass secrets [--passkey]  List visible Kitshn secrets and access
  kitpass values [--passkey]   List plain value names without their contents
  kitpass secret "Room / Card" KEY [--passkey]  Pipe one secret or start a Kitshn Ask
  kitpass value "Room / Card" KEY [--passkey]   Pipe a plain value
  kitpass add-item secret|value [--passkey]     Choose a card and enter a new key and content
  kitpass update-item|delete-item "Room / Card" KEY [--passkey]  Change a stored item
  kitpass access [--passkey]   Show cards where key names need more access
  kitpass access "Room / Card" Load names for one card (Kitshn also returns readable plain values)
  kitpass wire-request "Room / Card" [KEY [secret|value]] [--passkey]  Draft a request for the owner
  kitpass chrome EXTENSION_ID [--items|--secrets]  Link Chrome, optionally across cards

Logins:
  kitpass vaults [--passkey]   Find private Kitshn vaults and shared logins
  kitpass connect [--passkey]  Choose a login vault by Room and name
  kitpass list                 List titles, origins and IDs
  kitpass search               Prompt for a search term
  kitpass add                  Add a login
  kitpass edit ID              Update a login
  kitpass favorite ID          Toggle a favorite
  kitpass get ID               Pipe the password to another program
  kitpass remove ID            Delete after confirmation
  kitpass generate [LENGTH]    Pipe a random password to another program
  kitpass import CSV           Preview, then skip or update duplicates
  kitpass backup FILE          Save an encrypted snapshot
  kitpass restore FILE         Restore a Kitshn backup to its empty vault
  kitpass stop-restore         Stop an interrupted restore and keep saved entries

Sharing:
  kitpass shares               Show shared keys, direct Wires and requests
  kitpass share ID             Give timed access to one saved login
  kitpass shared KEY [--passkey]  Pipe one shared password after a fresh Kitshn read
  kitpass revoke WIRE          Withdraw one direct login Wire
  kitpass unshare KEY          Delete a shared copy after revocation
  kitpass request ID           Show an Ask and its Kitshn review page
  kitpass test KEY             Start the key’s configured test Action
  kitpass rotate KEY           Start the key’s configured rotation Action

Independent vaults:
  kitpass connect-site CARD [SHARES] [--passkey]  Use independent encryption
  kitpass init KEYFILE         Create a device vault
  kitpass init-password KEYFILE Create a password vault instead
  kitpass link                 Trust this device with a recovery key
  kitpass rekey KEYFILE        Rotate keys and trust only this device
  kitpass passwd KEYFILE       Change password and recovery key
  kitpass recover KEYFILE      Reset with the old recovery key
  kitpass restore FILE KEYFILE Restore to a new device vault and save its new key

Kitpass reuses your Kitshn passkey session. Use --passkey to require it.
Kitshn vaults need no init, password or recovery file. Use KITPASS_VAULT to override the saved vault.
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
async function itemContent() {
  const first = await prompt("New content");
  if (process.stdin.isTTY) return first;
  const linesOfText = [first];
  for (;;) {
    const next = await lines!.next();
    if (next.done) return linesOfText.join("\n");
    linesOfText.push(next.value);
  }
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
const unlockHint =
  "Unlock protected items with kitshn login --passkey, then run kitpass home.";
const accessHint = "Some cards hide item names. Run kitpass access.";
async function main() {
  if (cmd === "--version") return console.log(version);
  if (cmd?.startsWith("chrome-extension://")) return await chromeHost(cmd);
  if (
    cmd === "chrome" &&
    arg &&
    (!extra.length ||
      (extra.length === 1 && ["--secrets", "--items"].includes(extra[0])))
  ) {
    install(arg, extra.length === 1, extra[0] === "--items");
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
    const strong = arg === "--passkey";
    const page = await home({ strong, strict: strong });
    console.log(
      clean(
        [
          page.account.name,
          page.account.kind,
          page.account.zone,
          ...(page.account.strong ? ["Passkey"] : []),
        ].join(" · "),
      ),
    );
    const table: string[][] = [
      ...page.vaults.map((v) => [
        clean(v.room + " / " + v.name),
        clean(v.owner ? "Login vault" : "Shared logins"),
        "",
        clean(
          v.protected ? "Passkey" : v.connected ? "Connected" : "Available",
        ),
      ]),
      ...(page.catalog?.entries ?? []).map((item) => [
        clean(item.room + " / " + item.card),
        clean(item.key),
        clean(item.kind),
        clean(item.access),
      ]),
    ];
    if (process.stdout.isTTY && table.length) {
      const widths = [0, 1, 2].map((col) =>
        Math.max(...table.map((row) => row[col].length)),
      );
      for (const row of table) {
        const cols = [
          row[0].padEnd(widths[0]),
          row[1].padEnd(widths[1]),
          ...(widths[2] ? [row[2].padEnd(widths[2])] : []),
          row[3],
        ];
        console.log(cols.join("  "));
      }
    } else {
      for (const row of table)
        console.log(row.filter(Boolean).join("  "));
    }
    if (page.notice) console.error(page.notice);
    if (page.unlock && !page.notice) {
      if (page.catalog?.entries.length || page.vaults.some((v) => !v.protected))
        console.error(unlockHint);
      else console.log(unlockHint);
    } else if (
      !page.notice &&
      !page.vaults.length &&
      !page.catalog?.entries.length
    )
      console.log(
        page.catalog?.requests.length
          ? accessHint
          : page.catalog?.destinations.length
            ? "No items yet. Run kitpass add-item value to save your first value."
            : "No visible items. Check your account and access in Kitshn.",
      );
    return;
  }
  if (!cmd || ["help", "-h", "--help"].includes(cmd)) return console.log(help);
  if (["add-item", "update-item", "delete-item"].includes(cmd)) {
    const args = process.argv.slice(3);
    const strong = args.at(-1) === "--passkey";
    if (strong) args.pop();
    const add = cmd === "add-item";
    check(
      add
        ? args.length === 1 && ["secret", "value"].includes(args[0])
        : args.length === 2,
      "Check arguments with kitpass help.",
    );
    const list = await catalog(strong);
    let choices = list.destinations;
    if (add) {
      if (!choices.length)
        throw new Problem(
          list.unlocksDestination()
            ? list.notice || unlockHint
            : "No writable private cards. Create a vault in Kitpass.",
        );
      for (const [i, c] of choices.entries())
        console.error(clean(i + 1 + ". " + c.room + " / " + c.card));
      const index = Number(await prompt("Choose a card number")) - 1;
      choices = choices.filter((_, i) => i === index);
    } else {
      choices = choices.filter((c) =>
        [c.card, c.room + " / " + c.card].includes(args[0]),
      );
    }
    check(
      choices.length === 1,
      !add && !choices.length && list.unlocksDestination(args[0])
        ? list.notice || unlockHint
        : "Choose one private card by name or Room / Card.",
    );
    const card = choices[0];
    const key = add ? (await prompt("Key name")).trim() : args[1];
    const existing = list.entries.find(
      (e) => e.cardId === card.cardId && e.key === key,
    );
    check(
      add ? !existing : existing,
      add ? "That key already exists." : "No matching item.",
    );
    const kind = add ? args[0] : existing!.kind;
    check(kind === "secret" || kind === "value", "Choose secret or value.");
    console.error(
      clean(
        [
          card.room,
          card.card,
          key,
          kind === "secret" ? "Sealed secret" : "Plain value",
          "Control: " + card.audience.join(", "),
        ].join(" · "),
      ),
    );
    const remove = cmd === "delete-item";
    if (remove)
      check(
        (await prompt(
          "Type delete to remove this item and any preview override",
        )) === "delete",
        "Cancelled.",
      );
    const result = await writeItem({
      action: cmd,
      kind,
      strong: strong || card.protected,
      secretKey: key,
      cardId: card.cardId,
      revision: card.revision,
      value: remove ? undefined : await itemContent(),
    });
    console.log(result.notice);
    return;
  }
  if (
    ["secrets", "secret", "values", "value", "access", "wire-request"].includes(
      cmd,
    )
  ) {
    const args = process.argv.slice(3);
    const strong = args.at(-1) === "--passkey";
    if (strong) args.pop();
    if (cmd === "access" || cmd === "secrets" || cmd === "values") {
      check(
        !args.length || (cmd === "access" && args.length === 1),
        "Use kitpass " + cmd + " [--passkey].",
      );
      const list = await catalog(strong);
      if (list.notice) console.error(list.notice);
      if (cmd === "access") {
        if (args.length) {
          const choices = list.requests.filter(
            (c) =>
              c.access === "Load names" &&
              [c.card, c.room + " / " + c.card].includes(args[0]),
          );
          check(
            choices.length === 1,
            list.unlock ? unlockHint : "Choose one card marked Load names.",
          );
          const cardId = choices[0].cardId;
          const updated = await catalog(list.strong, {
            cardId,
            scope: list.scope,
          });
          check(!updated.notice, updated.notice ?? "");
          for (const row of updated.entries.filter((e) => e.cardId === cardId))
            console.log(clean([row.key, row.kind, row.access].join("  ")));
          return;
        }
        for (const card of list.requests)
          console.log(
            clean([card.room + " / " + card.card, card.access].join("  ")),
          );
        if (list.notice) return;
        if (list.unlock && list.requests.length) console.error(unlockHint);
        else if (list.unlock) console.log(unlockHint);
        else if (!list.requests.length)
          console.log("No cards need a listing request.");
        return;
      }
      const rows = list.entries.filter(
        (e) => e.kind === (cmd === "values" ? "value" : "secret"),
      );
      if (!rows.length && !list.notice)
        console.log(
          list.unlock
            ? unlockHint
            : list.requests.length
              ? accessHint
              : "No visible Kitshn " + cmd + ".",
        );
      else if (list.unlock && !list.notice) console.error(unlockHint);
      for (const row of rows)
        console.log(
          [row.room + " / " + row.card, row.key, row.access]
            .map(clean)
            .join("  "),
        );
      return;
    }
    const request = cmd === "wire-request";
    const kind = request ? args[2] : cmd === "value" ? "value" : "secret";
    check(
      kind === undefined || kind === "secret" || kind === "value",
      "Choose secret or value.",
    );
    check(
      args.length === 2 ||
        (request && (args.length === 1 || args.length === 3)),
      "Select a card and key from kitpass home.",
    );
    check(
      request || !process.stdout.isTTY,
      "Pipe the secret to a trusted tool.",
    );
    const list = await catalog(strong);
    const matching = new Set(
      (request && args.length === 1
        ? list.requests
        : [
            ...list.entries,
            ...list.requests.filter((c) => c.access === "Load names"),
          ]
      )
        .filter((row) =>
          [row.cardId, row.card, row.room + " / " + row.card].includes(args[0]),
        )
        .map((row) => row.cardId),
    );
    check(
      matching.size === 1,
      !matching.size && list.unlock
        ? unlockHint
        : "Choose one visible card by name or Room / Card.",
    );
    const result = useItem(
      list,
      [...matching][0],
      args[1] ?? "",
      request,
      kind,
    );
    if ("notice" in result && result.notice) throw new Problem(result.notice);
    check(typeof result.copy === "string", "No result.");
    if (request) return console.log(clean(result.copy));
    return output(result.copy);
  }
  if (cmd === "vaults" && !extra.length && (!arg || arg === "--passkey")) {
    const page = await browse(arg === "--passkey", { vaultsOnly: true });
    if (page.notice) console.error(page.notice);
    else if (page.unlock) console.error(unlockHint);
    for (const card of visibleVaults(page.map, page.strong))
      console.log(
        process.stdout.isTTY
          ? clean(card.room + " / " + card.name)
          : [card.id, card.room, card.name].map(clean).join("  "),
      );
    return;
  }
  if (cmd === "connect" || cmd === "connect-site") {
    const args = process.argv.slice(3);
    let strong = args.at(-1) === "--passkey";
    if (strong) args.pop();
    if (cmd === "connect" && !args.length) {
      const page = await browse(strong, { vaultsOnly: true });
      const choices = visibleVaults(page.map, page.strong);
      if (page.notice && !choices.length) throw new Problem(page.notice);
      if (page.unlock && !choices.length) throw new LoginRequired("passkey");
      if (page.notice) console.error(page.notice);
      else if (page.unlock) console.error(unlockHint);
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
      const selected = selectedVault(choices[n - 1].choice, page.strong);
      args.push(selected.id);
      strong ||= selected.requiresProof;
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
  if (
    cmd === "shared" &&
    arg &&
    (!extra.length || (extra.length === 1 && extra[0] === "--passkey"))
  ) {
    check(!process.stdout.isTTY, "Pipe the shared password to a trusted tool.");
    usePasskey(extra[0] === "--passkey");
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
    if (cmd === "get") {
      check(!process.stdout.isTTY, "Pipe the password to a trusted tool.");
      return output(readLogin(arg).password);
    }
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
