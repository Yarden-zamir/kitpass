import { readFile, stat, writeFile } from "node:fs/promises";
import {
  check,
  generate,
  login,
  merge,
  preview,
  search,
  fileLimit,
  type Login,
  Problem,
} from "./model";
import { create, unlock, backup, save, type Vault } from "./vault";
import type { store } from "./kitshn";

// One request per child process. Only the desktop process keeps the session between calls.
type Action = {
  action: string;
  key?: string;
  version?: number;
  pass: string;
  again: string;
  old: string;
  path: string;
  entry: Login;
  id: string;
  digest?: string;
};
export async function desktop(sync: ReturnType<typeof store>) {
  check(
    !process.stdin.isTTY && !process.stdout.isTTY,
    "This interface requires pipes.",
  );
  const input: Action = JSON.parse(await Bun.stdin.text());
  const { action, pass, again, old, path, id } = input;
  if (action === "generate") return { generated: generate() };
  const { box, version } = await sync();
  if (action === "status") return { exists: !!box };
  async function result(vault: Vault, write = false, code = "") {
    const nextVersion = write
      ? (await sync({ version, box: vault.box })).version
      : version;
    return {
      key: vault.key,
      version: nextVersion,
      code,
      items: search(vault.items, "").map(({ password, ...entry }) => entry),
    };
  }
  async function file() {
    check((await stat(path)).size <= fileLimit, "Choose a file under 8 MiB.");
    return readFile(path, "utf8");
  }
  if (action === "create" || action === "recover" || action === "rotate") {
    check(pass === again, "Passwords differ.");
    check(action === "create" ? !box : !!box, "Reload the vault.");
    if (action === "rotate")
      check(version === input.version, "Vault changed. Lock and reopen it.");
    const items = box
      ? (await unlock(box, old, action === "recover" ? "recovery" : "master"))
          .items
      : [];
    const next = await create(pass, items);
    return result(next.vault, true, next.code);
  }
  if (action === "restore") {
    check(!box, "A vault already exists.");
    return result(await unlock(backup(await file()), pass), true);
  }
  check(box, "No vault. Create one first.");
  if (action === "unlock") return result(await unlock(box, pass));
  check(
    version === input.version && input.key,
    "Vault changed. Lock and reopen it.",
  );
  const vault = await unlock(box, input.key, "session");
  if (action === "backup") {
    try {
      await writeFile(path, JSON.stringify(box), { flag: "wx", mode: 0o600 });
    } catch {
      throw new Problem("Choose a new, writable backup path.");
    }
    return { notice: "Encrypted backup saved." };
  }
  if (["preview", "import", "replace"].includes(action)) {
    const text = await file();
    const digest = new Bun.CryptoHasher("sha256").update(text).digest("hex");
    const plan = preview(text, vault.items);
    if (action === "preview")
      return {
        digest,
        summary: `${plan.additions.length} new · ${plan.updates.length} changed · ${plan.same.length} identical · ${plan.repeated.length} repeated · ${plan.invalid.length} invalid`,
        rows: [...plan.additions, ...plan.updates].map((e) =>
          [
            plan.updates.includes(e) ? "Changed" : "New",
            e.origin,
            e.username,
          ].join("  ·  "),
        ),
      };
    check(input.digest === digest, "The file changed. Preview again.");
    return result(
      await save(vault, merge(vault.items, plan, action === "replace")),
      true,
    );
  }
  const entry = vault.items.find((e) => e.id === id);
  check(entry || action === "save", "Login missing.");
  if (action === "detail") return { detail: entry };
  if (action === "copy") return { copy: entry!.password };
  const next = vault.items.filter((e) => e !== entry);
  if (action === "save")
    next.push(
      login({
        ...input.entry,
        id: entry?.id ?? crypto.randomUUID(),
        favorite: entry?.favorite ?? false,
      }),
    );
  else if (action === "favorite")
    next.push({ ...entry!, favorite: !entry!.favorite });
  else check(action === "delete", "Unknown command.");
  return result(await save(vault, next), true);
}
