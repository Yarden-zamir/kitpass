import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { writeFile, readFile, stat } from "node:fs/promises";
import {
  site,
  endpoint,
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
import { create, unlock, save, backup, type Envelope } from "./vault";
import { desktop } from "./desktop";
import { request, store } from "./kitshn";

const help = `Kitpass · encrypted logins for Kitshn

  kitpass init KEYFILE          Create a vault and save the recovery key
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
  kitpass restore FILE          Restore to an empty account
  kitpass passwd KEYFILE        Change password and recovery key
  kitpass recover KEYFILE       Reset with the old recovery key

Set KITPASS_URL to the Kitshn site. The default is http://127.0.0.1:18787.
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
  check(
    arg && (await stat(arg)).size <= fileLimit,
    "Choose a file under 8 MiB.",
  );
  return readFile(arg, "utf8");
}
async function protect(data: string) {
  check(arg, "Choose a new output path.");
  try {
    await writeFile(arg, data, { mode: 0o600, flag: "wx" });
  } catch {
    throw new Problem("Choose a new, writable output path.");
  }
}
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, "");
function connection() {
  const url = endpoint(process.env.KITPASS_URL ?? "http://127.0.0.1:18787");
  const token =
    process.env.KITPASS_URL && url.startsWith("https:")
      ? process.env.KITPASS_ACCESS_TOKEN
      : undefined;
  return store((write) => request(url, write, token));
}
async function main() {
  if (cmd === "--desktop") {
    try {
      process.stdout.write(JSON.stringify(await desktop(connection())));
    } catch (error) {
      process.stdout.write(JSON.stringify({ error: message(error) }));
    }
    return;
  }
  if (!cmd || ["help", "-h", "--help"].includes(cmd)) return console.log(help);
  const required = [
    "edit",
    "favorite",
    "get",
    "remove",
    "import",
    "backup",
    "restore",
    "init",
    "passwd",
    "recover",
  ];
  check(
    !extra.length &&
      (required.includes(cmd)
        ? !!arg
        : cmd === "generate" ||
          (!arg && ["add", "list", "search"].includes(cmd))),
    "Check arguments with kitpass help.",
  );
  if (cmd === "generate") return output(generate(arg ? Number(arg) : 24));
  const sync = connection();
  const { box, version } = await sync();
  const put = async (value: Envelope) => {
    await sync({ box: value, version });
    console.log("Saved.");
  };
  async function reset(items: Login[]) {
    const pass = await prompt("New master password (14+ characters)");
    check(
      pass === (await prompt("Repeat master password")),
      "Passwords differ.",
    );
    const { vault, code } = await create(pass, items);
    await protect(code + "\n");
    await put(vault.box);
  }
  if (cmd === "init" || cmd === "restore") {
    check(!box, "A vault already exists.");
    if (cmd === "init") return reset([]);
    const snapshot = backup(await file());
    const mode = await prompt(
      "Type recovery to use a recovery key, or press Enter for a password.",
    );
    await unlock(
      snapshot,
      await prompt("Backup password or key"),
      mode === "recovery" ? "recovery" : "master",
    );
    return put(snapshot);
  }
  check(box, "No vault. Use kitpass init KEYFILE.");
  if (cmd === "backup") return protect(JSON.stringify(box));
  const vault =
    cmd === "recover"
      ? await unlock(box, await prompt("Recovery key"), "recovery")
      : await unlock(box, await prompt("Master password"));
  const items = vault.items;
  const commit = async (next: Login[]) => put((await save(vault, next)).box);
  if (cmd === "passwd" || cmd === "recover") return reset(items);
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
    id: current?.id ?? crypto.randomUUID(),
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
  process.exitCode = 1;
} finally {
  reader?.close();
}
