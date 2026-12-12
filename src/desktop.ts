import { readFile, stat, writeFile } from "node:fs/promises";
import {
  check,
  message,
  generate,
  login,
  merge,
  preview,
  search,
  fileLimit,
  type Login,
  Problem,
} from "./model";
import {
  create,
  createDevice,
  unlock,
  backup,
  save,
  type Vault,
  envelope,
} from "./vault";
import {
  directory,
  shared,
  share,
  revoke,
  requestStatus,
  keyAction,
  type Grant,
} from "./sharing";
import { openDevice, trust, route, shares, daemon, configure } from "./native";
import { update, type store } from "./kitshn";

// One request per child process. Only the desktop process keeps the session between calls.
type Action = {
  action: string;
  route: string;
  grant: Grant;
  siteCard: string;
  storeCard: string;
  strong: boolean;
  previewSite: boolean;
  key?: string;
  version?: number;
  stamp?: string;
  pending?: unknown;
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
  if (action === "connect") {
    check(
      !process.env.KITPASS_CARD && !process.env.KITPASS_URL,
      "Remove environment overrides first.",
    );
    configure(input.siteCard, input.storeCard || undefined, input.strong);
    return { connected: true };
  }
  if (
    action === "status" &&
    !daemon &&
    !process.env.KITPASS_URL &&
    !input.previewSite
  )
    return { choose: true };
  if (action !== "status" && input.route !== route)
    return {
      lock: true,
      error: "The Kitshn connection changed. Reopen your vault.",
    };
  const response = await sync().catch((error) => ({
    lock: true,
    error: message(error),
  }));
  if ("error" in response) return response;
  const fresh = response;
  const { box, version } = fresh;
  const fingerprint = (record: typeof fresh) =>
    new Bun.CryptoHasher("sha256")
      .update(
        JSON.stringify([
          record.principal,
          record.version,
          record.box &&
            Object.entries(record.box).sort(([a], [b]) => a.localeCompare(b)),
        ]),
      )
      .digest("hex");
  const stamp = fingerprint(fresh);
  if (action === "status")
    return {
      stamp,
      exists: !!box,
      device: box?.format === 2,
      route,
      daemon,
      sharing: !!shares,
    };
  if (input.stamp !== stamp)
    return {
      lock: true,
      error: "Account or vault changed. Lock and reopen it.",
    };
  function stage({ vault, code }: { vault: Vault; code: string }) {
    return { key: vault.key, pending: vault.box, code, version, stamp };
  }
  async function result(vault: Vault, write = false) {
    const saved = write ? await update(sync, fresh, vault.box) : fresh;
    const nextVersion = saved.version;
    return {
      device: vault.box.format === 2,
      key: vault.key,
      version: nextVersion,
      stamp: fingerprint(saved),
      items: search(vault.items, "").map(({ password, ...entry }) => entry),
    };
  }
  async function file() {
    check((await stat(path)).size <= fileLimit, "Choose a file under 8 MiB.");
    return readFile(path, "utf8");
  }
  if (action === "done") {
    check(input.key && input.version === version, "Reload the vault.");
    const pending = await unlock(envelope(input.pending), input.key, "session");
    if (pending.box.format === 2) await trust(pending);
    return result(pending, true);
  }
  if (action === "setup" || action === "rekey") {
    if (action === "setup") check(!box, "A vault already exists.");
    else
      check(
        box && input.key && version === input.version,
        "Lock and reopen your vault.",
      );
    const next = await createDevice(
      box ? (await unlock(box, input.key!, "session")).items : [],
    );
    return stage(next);
  }
  if (action === "link") {
    check(box?.format === 2, "Check the vault type.");
    const linked = await unlock(box, old, "recovery");
    await trust(linked);
    return result(linked);
  }
  if (action === "inspect")
    return { restoreDevice: backup(await file()).format === 2 };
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
    return stage(next);
  }
  if (action === "restore") {
    check(!box, "A vault already exists.");
    const snapshot = backup(await file());
    const restored = await unlock(
      snapshot,
      snapshot.format === 2 ? old : pass,
      snapshot.format === 2 ? "recovery" : "master",
    );
    return stage(await createDevice(restored.items));
  }
  check(box, "No vault. Create one first.");
  if (action === "unlock")
    return result(
      box.format === 2 ? await openDevice(box) : await unlock(box, pass),
    );
  check(
    version === input.version && input.key,
    "Vault changed. Lock and reopen it.",
  );
  const vault = await unlock(box, input.key, "session");
  if (action === "shares" || action === "recipients") {
    const entry = vault.items.find((e) => e.id === id);
    if (action === "recipients") check(entry, "Choose a saved login.");
    return { directory: directory(), action, title: entry?.name };
  }
  if (action === "ask") return requestStatus(id);
  if (action === "test" || action === "rotate-key")
    return {
      notice: keyAction(
        id,
        action === "test" ? "test" : "rotate",
        input.digest ?? "",
      ),
    };
  if (action === "identify") {
    const { name, origin, username } = shared(id);
    return { info: { name, origin, username, key: id } };
  }
  if (action === "shared") return { copy: shared(id).password };
  if (action === "revoke") {
    revoke(id);
    return {
      notice: "Wire withdrawn. Other grants and copies can remain.",
      refresh: true,
    };
  }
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
  if (action === "share") {
    const result = share(entry!, input.grant);
    return {
      notice:
        "Shared until " +
        new Date(result.endsAt).toISOString().slice(11, 16) +
        " UTC.",
      refresh: true,
    };
  }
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
