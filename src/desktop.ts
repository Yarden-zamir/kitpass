import { homeCommand } from "./home";
import { roomChoices, createVault } from "./setup";
import { account } from "./auth";
import { desktopLink, install } from "./chrome-host";
import { catalogCommand, type CatalogCommand } from "./catalog";
import {
  managed,
  passkey,
  connection,
  usePasskey,
  managedRoute,
  LoginRequired,
} from "./native";
import {
  snapshot,
  authority,
  readLogin,
  loginId,
  commitManaged,
  summary,
  accessLost,
  imported,
  exportManaged,
  restoreManaged,
  stopRestore,
  current,
} from "./managed";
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
  managedBackupLimit,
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
  vaults,
  selectedVault,
  shared,
  share,
  revoke,
  requestStatus,
  keyAction,
  type Grant,
} from "./sharing";
import { openDevice, trust, route, shares, daemon, configure } from "./native";
import { update } from "./kitshn";

// One request per child process. Only the desktop process keeps the session between calls.
type Action = CatalogCommand & {
  action: string;
  route: string;
  grant: Grant;
  viewer?: string;
  resume?: boolean;
  loadCard?: string;
  items?: boolean;
  updateLink?: boolean;
  linkFolder?: boolean;
  choice: string;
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
  account?: Login;
  id: string;
  digest?: string;
};
export async function desktop() {
  check(
    !process.stdin.isTTY && !process.stdout.isTTY,
    "This interface requires pipes.",
  );
  const input: Action = JSON.parse(await Bun.stdin.text());
  const { pass, again, old, path, id } = input;
  const action =
    input.action === "start"
      ? managed || (!daemon && !process.env.KITPASS_URL)
        ? "home"
        : "status"
      : input.action;
  if (action === "home")
    return {
      ...(await homeCommand(input)),
      route: managed ? route : "",
      sharing: !!managed,
    };
  if (managed && action !== "chrome-link") usePasskey(input.strong);
  if (
    [
      "catalog",
      "secret",
      "wire-request",
      "add-item",
      "update-item",
      "delete-item",
    ].includes(action)
  )
    return catalogCommand(input);
  if (action === "account")
    return { account: account(passkey || input.strong, managed) };
  if (action === "chrome-link")
    install(
      id,
      input.items === true || input.strong === true,
      input.items === true,
      input,
    );
  if (["chrome-status", "chrome-link", "chrome-unlink"].includes(action))
    return {
      chrome: desktopLink(action === "chrome-unlink", input.revision),
      linkRoute: managed ? route : "",
      vault: !!managed,
    };
  if (action === "generate") return { generated: generate() };
  if (action === "rooms") return roomChoices(input.strong, input.viewer);
  if (action === "create-vault")
    return createVault(input.choice, id, input.strong);
  if (action === "vaults") return { vaults: vaults(input.strong) };
  if (action === "connect") {
    check(
      !process.env.KITPASS_VAULT &&
        !process.env.KITPASS_CARD &&
        !process.env.KITPASS_URL,
      "Remove environment overrides first.",
    );
    const selected = selectedVault(input.choice, input.strong);
    // Proof obtained for a different action is not a saved vault preference.
    configure(selected.id, undefined, selected.requiresProof);
    return {
      connected: true,
      route: managedRoute(selected.id),
      protected: selected.requiresProof,
    };
  }
  if (managed && action === "status")
    return { exists: true, managed: true, passkey, route, sharing: true };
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
  if (managed) {
    let checked = false;
    try {
      if (action === "check-access") {
        check(
          authority().scope === input.scope,
          "Kitshn access changed. Unlock again.",
        );
        return { access: true };
      }
      if ((action === "copy" && input.scope) || action === "copy-user") {
        const item = readLogin(id, {
          scope: input.scope,
          account: input.account,
        });
        if (action === "copy-user")
          check(item.username, "This login has no username.");
        return { copy: action === "copy" ? item.password : item.username };
      }
      const state =
        action === "unlock"
          ? snapshot(input.viewer)
          : current(input.stamp ?? "");
      checked = true;
      if (action === "unlock") return summary(state);
      if (action === "copy-draft") return { copyDraft: true };
      if (action === "stop-restore") return summary(stopRestore(state));
      if (action === "share" || action === "recipients")
        check(!state.restore, "Finish the interrupted restore before sharing.");
      if (action === "restore")
        return summary(await restoreManaged(state, await file()));
      if (action === "backup")
        return await writeBackup(await exportManaged(state));
      return await operate(state.items, async (items) =>
        summary(
          commitManaged(
            state,
            action === "import" || action === "replace"
              ? imported(state, items)
              : items,
          ),
        ),
      );
    } catch (error) {
      return {
        error: message(error),
        auth: error instanceof LoginRequired ? error.method : undefined,
        lock: action !== "unlock" && (!checked || accessLost(input.stamp)),
      };
    }
  }
  const sync = connection();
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
    const limit =
      managed && action === "restore" ? managedBackupLimit : fileLimit;
    check(
      (await stat(path)).size <= limit,
      "Choose a file up to " + limit / 1024 / 1024 + " MiB.",
    );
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
  if (action === "backup") return writeBackup(box);
  return operate(vault.items, async (next) =>
    result(await save(vault, next), true),
  );
  async function writeBackup(value: unknown) {
    try {
      await writeFile(path, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    } catch {
      throw new Problem("Choose a new, writable backup path.");
    }
    return { notice: "Encrypted backup saved." };
  }
  async function operate(
    items: Login[],
    commit: (items: Login[]) => Promise<object>,
  ): Promise<unknown> {
    if (action === "shares" || action === "recipients") {
      const entry = items.find((e) => e.id === id);
      if (action === "recipients") check(entry, "Choose a saved login.");
      return { directory: directory(items), action, title: entry?.name };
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
    if (["preview", "import", "replace"].includes(action)) {
      const text = await file();
      const digest = new Bun.CryptoHasher("sha256").update(text).digest("hex");
      const plan = preview(text, items);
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
      return commit(merge(items, plan, action === "replace"));
    }
    const entry = items.find((e) => e.id === id);
    check(entry || action === "save", "Login missing.");
    if (action === "share") {
      const result = share(entry!, input.grant);
      return {
        notice:
          "Shared until " +
          new Date(result.endsAt).toISOString().slice(11, 16) +
          " UTC. Share reference " +
          result.reference +
          ".",
        refresh: true,
      };
    }
    if (action === "detail") return { detail: entry };
    if (action === "copy") return { copy: entry!.password };
    if (action === "copy-user") {
      check(entry!.username, "This login has no username.");
      return { copy: entry!.username };
    }
    const next = items.filter((e) => e !== entry);
    if (action === "save") {
      check(!id || entry, "Refresh this login.");
      const updated = login({
        ...input.entry,
        id: entry?.id ?? (managed ? loginId() : crypto.randomUUID()),
        favorite:
          typeof input.entry.favorite === "boolean"
            ? input.entry.favorite
            : (entry?.favorite ?? false),
      });
      return { ...(await commit([...next, updated])), selected: updated.id };
    }
    if (action === "favorite")
      next.push({ ...entry!, favorite: !entry!.favorite });
    else check(action === "delete", "Unknown command.");
    return commit(next);
  }
}
