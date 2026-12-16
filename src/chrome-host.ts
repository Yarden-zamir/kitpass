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
const macBrowsers = [
  ["Google Chrome", "Library/Application Support/Google/Chrome"],
  ["Google Chrome Canary", "Library/Application Support/Google/Chrome Canary"],
  ["Google Chrome Beta", "Library/Application Support/Google/Chrome Beta"],
  ["Google Chrome Dev", "Library/Application Support/Google/Chrome Dev"],
  ["Chromium", "Library/Application Support/Chromium"],
  ["Brave", "Library/Application Support/BraveSoftware/Brave-Browser"],
  ["Arc", "Library/Application Support/Arc/User Data"],
  ["Microsoft Edge", "Library/Application Support/Microsoft Edge"],
  ["Vivaldi", "Library/Application Support/Vivaldi"],
  ["Opera", "Library/Application Support/com.operasoftware.Opera"],
] as const;
const linuxBrowsers = [
  ["Google Chrome", ".config/google-chrome"],
  ["Google Chrome Beta", ".config/google-chrome-beta"],
  ["Google Chrome Unstable", ".config/google-chrome-unstable"],
  ["Chromium", ".config/chromium"],
  ["Brave", ".config/BraveSoftware/Brave-Browser"],
  ["Microsoft Edge", ".config/microsoft-edge"],
  ["Vivaldi", ".config/vivaldi"],
  ["Opera", ".config/opera"],
] as const;
function realDir(path: string) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}
function browserList() {
  check(
    ["darwin", "linux"].includes(process.platform),
    "Chrome linking supports macOS and Linux.",
  );
  return process.platform === "darwin" ? macBrowsers : linuxBrowsers;
}
function folder() {
  const [, base] = browserList()[0];
  return join(homedir(), base, "NativeMessagingHosts");
}
function browserTargets() {
  const home = homedir();
  const list = browserList();
  const primaryDir = join(home, list[0][1], "NativeMessagingHosts");
  const targets: { name: string; dir: string }[] = [
    { name: list[0][0], dir: primaryDir },
  ];
  for (const [name, rel] of list.slice(1)) {
    const root = join(home, rel);
    const dir = join(root, "NativeMessagingHosts");
    if (realDir(root) && (!existsSync(dir) || realDir(dir)))
      targets.push({ name, dir });
  }
  return targets;
}
function readManifest(file: string): string | null {
  if (!existsSync(file)) return null;
  check(
    lstatSync(file).isFile(),
    "A different Kitpass installation manages Chrome.",
  );
  return readFileSync(file, "utf8");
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
    const existing = inspectLink();
    check(existing.status.linked && existing.status.revision === revision, linkChanged);
    for (const state of existing.states)
      if (state.raw !== null) unlinkSync(state.file);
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
  const { status: existing, states } = inspectLink();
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
  const payload = JSON.stringify({
    name: host,
    description: values ? withItems : secrets ? withSecrets : registration,
    path: process.execPath,
    type: "stdio",
    allowed_origins: ["chrome-extension://" + id + "/"],
  });
  for (const state of states) {
    mkdirSync(state.dir, { recursive: true, mode: 0o700 });
    check(realDir(state.dir), "Cannot write Chrome native messaging host.");
    writeFileSync(state.file, payload, {
      mode: 0o600,
      flag: state.raw !== null ? "w" : "wx",
    });
  }
}
function inspectLink() {
  const states = browserTargets().map((target) => {
    const file = join(target.dir, host + ".json");
    return { ...target, file, raw: readManifest(file) };
  });
  // Capture both the actual registration and the intended destination when
  // the link panel opens. Its caller can still be on a sign-in or site screen.
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        process.execPath,
        registration,
        shares,
        states.map((state) => [state.dir, state.raw]),
      ]),
    )
    .digest("hex");
  const browsers = states.map((state) => state.name);
  const present = states.filter((state) => state.raw !== null);
  if (present.length === 0)
    return { states, status: { linked: false, revision, browsers } };
  for (const state of present) {
    const entry = JSON.parse(state.raw!);
    check(
      entry.name === host && entry.path === process.execPath,
      "A different Kitpass installation manages Chrome.",
    );
  }
  const primary = states[0].raw !== null ? states[0] : present[0];
  const entry = JSON.parse(primary.raw!);
  const origins = entry.allowed_origins;
  const extension =
    Array.isArray(origins) &&
    origins.length === 1 &&
    typeof origins[0] === "string"
      ? /^chrome-extension:\/\/([a-p]{32})\/$/.exec(origins[0])?.[1]
      : undefined;
  const synced = states.every((state) => state.raw === primary.raw);
  return {
    states,
    status: {
      linked: true,
      revision,
      current:
        !!extension &&
        synced &&
        [registration, withSecrets, withItems].includes(entry.description),
      secrets: [withSecrets, withItems].includes(entry.description),
      values: entry.description === withItems,
      extension,
      browsers,
    },
  };
}
function chromeLink() {
  return inspectLink().status;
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
  const rawManifest = readManifest(join(folder(), host + ".json"));
  check(rawManifest !== null, "Check the Kitpass extension ID.");
  const manifest = JSON.parse(rawManifest);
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
          ...(await homeCommand(input, { secrets, values })),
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
