import { catalogCommand } from "./catalog";
// Only the explicitly registered Kitpass extension can use this host. No generic op forwarding.
import { managed, passkey, shares } from "./native";
import {
  snapshot,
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
  mkdirSync,
  writeFileSync,
  readFileSync,
  readSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
export function install(id: string, secrets = false) {
  check(
    /^[a-p]{32}$/.test(id) && !!Bun.main.startsWith("/$bunfs/"),
    "Use the compiled CLI and the installed Kitpass extension ID.",
  );
  check(managed || shares || secrets, "Run kitpass connect first.");
  const dir = folder();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(dir, host + ".json"),
    JSON.stringify({
      name: host,
      description: secrets ? withSecrets : registration,
      path: process.execPath,
      type: "stdio",
      allowed_origins: ["chrome-extension://" + id + "/"],
    }),
    { mode: 0o600 },
  );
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
  key: string;
  entry: import("./model").Login;
  data: string;
  replace: boolean;
};
async function vaultCommand(input: Command) {
  check(managed, "Run kitpass connect first.");
  const { action, stamp, key } = input;
  if (action === "vault.open") return summary(snapshot());
  let state;
  try {
    state = current(stamp);
  } catch (error) {
    return { error: message(error), lock: true };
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
      const secrets = manifest.description === withSecrets;
      if (!secrets && manifest.description !== registration)
        return {
          error:
            "Vault connection changed. Register this extension with kitpass chrome again.",
          lock:
            input.action !== "vault.status" && input.action !== "vault.open",
        };
      if (input.action === "vault.status" && (secrets || managed))
        return { vault: managed, passkey, secrets };
      if (
        ["vault.catalog", "vault.secret", "vault.wire-request"].includes(
          input.action,
        )
      ) {
        check(secrets, "Link Chrome with --secrets to browse Kitshn cards.");
        return catalogCommand({ ...input, action: input.action.slice(6) });
      }
      check(managed || shares, "Connect a vault first.");
      if (input.action?.startsWith("vault.")) {
        try {
          return await vaultCommand(input);
        } catch (error) {
          return {
            error: message(error),
            lock:
              input.action !== "vault.open" &&
              input.action !== "vault.status" &&
              accessLost(input.stamp),
          };
        }
      }
      if (managed) {
        if (!input.stamp) return { error: "Unlock Kitpass first.", lock: true };
        try {
          current(input.stamp);
        } catch (error) {
          return { error: message(error), lock: true };
        }
      }
      if (input.action === "list") {
        const { entries, name, wires } = directory();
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
      return { error: message(error) };
    }
  }
  let payload = Buffer.from(JSON.stringify(await answer()));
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
