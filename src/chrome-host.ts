import { homeCommand } from "./home";
import { account, signIn } from "./auth";
import { catalogCommand } from "./catalog";
// Only the explicitly registered Kitpass extension can use this host. No generic op forwarding.
import { managed, passkey, shares, usePasskey, LoginRequired } from "./native";
import {
  snapshot,
  authority,
  readLogin,
  accessLost,
  summary,
  current,
  commitManaged,
  imported,
  exportManaged,
  restoreManaged,
  stopRestore,
  loginId,
} from "./managed";
import { login, preview, merge, fileLimit } from "./model";
import {
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { check, message } from "./model";
import { directory, shared } from "./sharing";

const replyLimit = 1024 * 1024;
const host = "com.kitshn.kitpass";
const registration = managed
  ? "Kitpass vault · " + managed
  : shares
    ? "Kitpass shared logins"
    : "Kitpass";
const withSecrets = registration + " · Kitshn secrets";
const withItems = registration + " · Kitshn secrets and values";
function folder() {
  check(
    ["darwin", "linux"].includes(process.platform),
    "Chrome linking supports macOS and Linux.",
  );
  return join(
    homedir(),
    process.platform === "darwin"
      ? "Library/Application Support/Google/Chrome"
      : ".config/google-chrome",
    "NativeMessagingHosts",
  );
}
// Compare only the files in Kitpass's own extension folder. Never inspect a
// Chrome profile or follow a link out of the folder.
function matchesBundle(source: string, installed: string): boolean {
  if (!lstatSync(installed).isDirectory()) return false;
  const original = readdirSync(source, { withFileTypes: true });
  if (readdirSync(installed).length !== original.length) return false;
  return original.every((entry) => {
    const reference = join(source, entry.name);
    const target = join(installed, entry.name);
    if (entry.isDirectory()) return matchesBundle(reference, target);
    const file = lstatSync(target);
    return (
      entry.isFile() &&
      file.isFile() &&
      file.nlink === 1 &&
      file.size === lstatSync(reference).size &&
      readFileSync(reference).equals(readFileSync(target))
    );
  });
}
function installedExtension() {
  if (
    process.platform !== "darwin" ||
    !process.execPath.endsWith("/Contents/MacOS/kitpass-cli")
  )
    return;
  try {
    const source = join(dirname(process.execPath), "../Resources/Chrome");
    const folder = join(
      realpathSync(homedir()),
      "Library/Application Support/Kitpass/Chrome",
    );
    if (
      !existsSync(source) ||
      realpathSync(folder) !== folder ||
      !matchesBundle(source, folder)
    )
      return;
    // Chromium uses the canonical path for unpacked extensions without a key.
    const digest = createHash("sha256")
      .update(folder)
      .digest("hex")
      .slice(0, 32);
    return Array.from(
      digest,
      (hex) => "abcdefghijklmnop"[parseInt(hex, 16)],
    ).join("");
  } catch {
    return;
  }
}
const linkChanged = "The vault or Chrome link changed. Open Link Chrome again.";
export function desktopLink(remove: boolean, revision?: string) {
  if (remove) {
    const existing = chromeLink();
    check(existing.linked && existing.revision === revision, linkChanged);
    unlinkSync(join(folder(), host + ".json"));
  }
  const status = chromeLink();
  if (status.current) return status;
  const suggested = installedExtension();
  return status.linked && status.extension !== suggested
    ? status
    : { ...status, suggested };
}
export function install(
  id: string,
  secrets = false,
  values = false,
  panel?: { revision?: string; updateLink?: boolean; linkFolder?: boolean },
) {
  check(
    /^[a-p]{32}$/.test(id) && !!Bun.main.startsWith("/$bunfs/"),
    "Copy the link ID from the Kitpass extension.",
  );
  check(
    managed || shares || secrets,
    "Choose a vault or allow secrets across cards.",
  );
  const existing = chromeLink();
  if (panel) check(panel.revision === existing.revision, linkChanged);
  if (panel?.linkFolder)
    check(
      !existing.current &&
        (!existing.linked || existing.extension === id) &&
        id === installedExtension(),
      "The extension or link changed. Open Link Chrome again.",
    );
  if (panel?.updateLink)
    check(existing.current && existing.extension === id, linkChanged);
  const dir = folder();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(dir, host + ".json"),
    JSON.stringify({
      name: host,
      description: values ? withItems : secrets ? withSecrets : registration,
      path: process.execPath,
      type: "stdio",
      allowed_origins: ["chrome-extension://" + id + "/"],
    }),
    { mode: 0o600, flag: existing.linked ? "w" : "wx" },
  );
}
function chromeLink() {
  const file = join(folder(), host + ".json");
  // Capture both the actual registration and the intended destination when
  // the link panel opens. Its caller can still be on a sign-in or site screen.
  const raw = existsSync(file) ? readFileSync(file, "utf8") : null;
  const revision = createHash("sha256")
    .update(JSON.stringify([process.execPath, registration, shares, raw]))
    .digest("hex");
  if (raw === null) return { linked: false, revision };
  const entry = JSON.parse(raw);
  check(
    entry.name === host && entry.path === process.execPath,
    "A different Kitpass installation manages Chrome.",
  );
  const origins = entry.allowed_origins;
  const extension =
    Array.isArray(origins) &&
    origins.length === 1 &&
    typeof origins[0] === "string"
      ? /^chrome-extension:\/\/([a-p]{32})\/$/.exec(origins[0])?.[1]
      : undefined;
  return {
    linked: true,
    revision,
    current:
      !!extension &&
      [registration, withSecrets, withItems].includes(entry.description),
    secrets: [withSecrets, withItems].includes(entry.description),
    values: entry.description === withItems,
    extension,
  };
}
function read(n: number) {
  const buf = Buffer.alloc(n);
  for (let offset = 0; offset < n;) {
    const count = readSync(0, buf, offset, n - offset, null);
    if (!count) throw Error();
    offset += count;
  }
  return buf;
}
type Command = {
  action: string;
  stamp: string;
  viewer?: string;
  scope?: string;
  key: string;
  entry: import("./model").Login;
  account?: import("./model").LoginSummary;
  data: string;
  replace: boolean;
};
async function vaultCommand(input: Command) {
  check(managed, "Run kitpass connect first.");
  const { action, stamp, key } = input;
  if (action === "vault.open")
    return summary(snapshot(input.viewer, input.scope));
  let state;
  try {
    if (action === "vault.check-access") {
      check(authority().scope === input.scope, "Kitshn access changed.");
      return { access: true };
    }
    if (action === "vault.use-login") {
      return {
        item: readLogin(key, { scope: input.scope, account: input.account }),
      };
    }
    state = current(stamp);
  } catch (error) {
    return {
      error: message(error),
      auth: error instanceof LoginRequired ? error.method : undefined,
      lock: true,
    };
  }
  check(state.owner, "Open Shared to check access.");
  const item = state.items.find((i) => i.id === key);
  const rest = state.items.filter((i) => i !== item);
  switch (action) {
    case "vault.stop-restore":
      return summary(stopRestore(state));
    case "vault.backup":
      return { box: await exportManaged(state, replyLimit) };
    case "vault.restore":
      return summary(await restoreManaged(state, input.data));
    case "vault.preview":
    case "vault.import": {
      const plan = preview(input.data, state.items);
      if (action === "vault.preview") {
        const safe = ({ password, ...e }: import("./model").Login) => e;
        return {
          plan: {
            ...plan,
            native: true,
            same: plan.same.map(safe),
            updates: plan.updates.map(safe),
            additions: plan.additions.map(safe),
          },
        };
      }
      return summary(
        commitManaged(
          state,
          imported(state, merge(state.items, plan, input.replace === true)),
        ),
      );
    }
    case "vault.save": {
      check(!key || item, "Refresh this login.");
      const updated = login({ ...input.entry, id: item?.id ?? loginId() });
      return {
        ...summary(commitManaged(state, [...rest, updated])),
        selected: updated.id,
      };
    }
    case "vault.favorite":
    case "vault.delete":
    case "vault.detail": {
      check(item, "Refresh this login.");
      if (action === "vault.detail") return { item };
      if (action === "vault.favorite")
        rest.push({ ...item, favorite: !item.favorite });
      return summary(commitManaged(state, rest));
    }
    default:
      throw Error();
  }
}
export async function chromeHost(origin: string) {
  check(
    !process.stdin.isTTY && !process.stdout.isTTY,
    "Use Chrome native messaging.",
  );
  const manifest = JSON.parse(
    readFileSync(join(folder(), host + ".json"), "utf8"),
  );
  check(
    manifest.allowed_origins?.length === 1 &&
      manifest.allowed_origins[0] === origin &&
      manifest.path === process.execPath,
    "Check the Kitpass extension ID.",
  );
  async function answer() {
    try {
      const count = read(4).readUInt32LE();
      check(
        count > 0 && count <= fileLimit * 2 + 4096,
        "Invalid Chrome request.",
      );
      const input = JSON.parse(read(count).toString());
      const values = manifest.description === withItems;
      const secrets = values || manifest.description === withSecrets;
      if (!secrets && manifest.description !== registration)
        return {
          error:
            "Vault connection changed. Link this extension again in Kitpass desktop.",
          lock: !["vault.status", "vault.open", "vault.home"].includes(
            input.action,
          ),
        };
      if ((managed || secrets) && input.action === "vault.home")
        return {
          connection: { vault: managed, passkey, secrets, values },
          ...(await homeCommand(
            input.strong,
            { secrets, values },
            input.viewer,
            input.resume,
            input.scope,
            input.loadCard,
          )),
        };
      if (managed && input.action !== "vault.status") usePasskey(input.strong);
      if (secrets || managed) {
        if (input.action === "vault.account")
          return {
            account: account(passkey || input.strong === true, managed),
          };
        if (input.action === "vault.sign-in")
          return await signIn(input.strong === true, (code) => send({ code }));
      }
      if (input.action === "vault.status" && (secrets || managed))
        return { vault: managed, passkey, secrets, values };
      if (
        [
          "vault.catalog",
          "vault.secret",
          "vault.wire-request",
          "vault.add-item",
          "vault.update-item",
          "vault.delete-item",
          "vault.form-values",
        ].includes(input.action)
      ) {
        check(secrets, "Link Chrome with --secrets to browse Kitshn cards.");
        return catalogCommand(
          { ...input, action: input.action.slice(6) },
          { values, vault: managed },
        );
      }
      check(managed || shares, "Connect a vault first.");
      if (input.action?.startsWith("vault.")) {
        try {
          return await vaultCommand(input);
        } catch (error) {
          return {
            error: message(error),
            auth: error instanceof LoginRequired ? error.method : undefined,
            lock:
              input.action !== "vault.open" &&
              input.action !== "vault.status" &&
              accessLost(input.stamp),
          };
        }
      }
      let logins;
      if (managed) {
        if (!input.stamp) return { error: "Unlock Kitpass first.", lock: true };
        try {
          logins = current(input.stamp).items;
        } catch (error) {
          return {
            error: message(error),
            auth: error instanceof LoginRequired ? error.method : undefined,
            lock: true,
          };
        }
      }
      if (input.action === "list") {
        const { entries, name, wires } = directory(logins);
        return {
          name,
          entries: entries.map(
            ({ key, label, state, oneShot, otherAccess }) => ({
              oneShot,
              otherAccess,
              key,
              label,
              state,
              conditions: wires
                .filter((w) => w.key === key)
                .map((w) => w.description),
            }),
          ),
        };
      }
      check(
        input.action === "read" && typeof input.key === "string",
        "Unknown Chrome request.",
      );
      return { item: shared(input.key) };
    } catch (error) {
      return {
        error: message(error),
        auth: error instanceof LoginRequired ? error.method : undefined,
      };
    }
  }
  send(await answer());
}
function send(response: object) {
  let payload = Buffer.from(JSON.stringify(response));
  if (payload.length > replyLimit)
    payload = Buffer.from(
      JSON.stringify({
        error:
          "The reply exceeds Chrome’s 1 MiB limit. Check the vault in Kitpass desktop.",
      }),
    );
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  const frame = Buffer.concat([header, payload]);
  for (let offset = 0; offset < frame.length;)
    offset += writeSync(1, frame, offset, frame.length - offset);
}
