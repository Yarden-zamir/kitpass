import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { execFile, spawnSync } from "node:child_process";
import { store, request } from "./kitshn";
import { endpoint, Problem, check } from "./model";
import { unlock, type Vault, type DeviceBox } from "./vault";

const dir = process.env.KITPASS_CONFIG_DIR || join(homedir(), ".kitpass");
const configFile = join(dir, "connection.json");
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export function configure(
  card: string,
  shares: string | undefined,
  passkey: boolean,
  siteMode = false,
) {
  check(
    typeof card === "string" &&
      idPattern.test(card) &&
      (!shares || (siteMode && idPattern.test(shares) && card !== shares)),
    "Enter a valid Kitshn vault card ID.",
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(
    configFile,
    JSON.stringify(
      siteMode ? { card, shares, passkey } : { vault: card, passkey },
    ),
    {
      mode: 0o600,
    },
  );
}
function config(): {
  invalid?: boolean;
  vault?: string;
  card?: string;
  shares?: string;
  passkey?: boolean;
} {
  if (
    process.env.KITPASS_VAULT ||
    process.env.KITPASS_CARD ||
    process.env.KITPASS_URL ||
    !existsSync(configFile)
  )
    return {};
  try {
    const raw = JSON.parse(readFileSync(configFile, "utf8"));
    if (
      typeof raw.vault === "string" &&
      idPattern.test(raw.vault) &&
      typeof raw.passkey === "boolean"
    )
      return { vault: raw.vault, passkey: raw.passkey };
    if (
      typeof raw.card === "string" &&
      idPattern.test(raw.card) &&
      typeof raw.passkey === "boolean" &&
      (!raw.shares || idPattern.test(raw.shares))
    )
      return raw as { card: string; shares?: string; passkey: boolean };
  } catch {}
  return { invalid: true };
}
const settings = config();
const cardId = process.env.KITPASS_CARD || settings.card;
export const managed = process.env.KITPASS_VAULT || settings.vault;
export const shares = managed || process.env.KITPASS_SHARES || settings.shares;
export const daemon = !!cardId;
const origin = endpoint(process.env.KITPASS_URL ?? "http://127.0.0.1:18787");
export const enforced = process.env.KITPASS_PASSKEY === "1";
export const vaultProof = enforced || settings.passkey === true;
export let passkey = vaultProof;
// Each companion handles one request. An explicit passkey session can
// strengthen the saved preference for that request only.
export function usePasskey(strong: unknown) {
  if (strong === true) passkey = true;
}
export const managedRoute = (card: string) => "Kitshn vault · " + card;
export const route = managed
  ? managedRoute(managed)
  : cardId
    ? "Kitshn card · " + cardId
    : new URL(origin).host;

function checkSettings() {
  check(
    !managed ||
      (idPattern.test(managed) &&
        !cardId &&
        !process.env.KITPASS_SHARES &&
        !process.env.KITPASS_URL),
    "Choose one Kitshn vault connection.",
  );
  check(
    process.env.KITPASS_PASSKEY === undefined ||
      ["0", "1"].includes(process.env.KITPASS_PASSKEY),
    "KITPASS_PASSKEY must be 0 or 1.",
  );
  check(!settings.invalid, "Set up Kitshn with kitpass connect.");
}
// The joined CLI owns Kitshn credentials. Never echo its output or put input in argv.
export class ApprovalPending extends Problem {}
export class KitshnUnavailable extends Problem {}
export class LoginRequired extends Problem {
  constructor(readonly method: "login" | "passkey") {
    super(
      method === "login"
        ? "Sign in with Kitshn to continue."
        : "This action needs a Kitshn passkey.",
    );
  }
}
export function kitshn() {
  const path = (process.env.PATH ?? "")
    .split(delimiter)
    .concat(
      join(homedir(), ".local/bin"),
      ...(process.platform === "darwin"
        ? ["/opt/homebrew/bin", "/usr/local/bin"]
        : []),
    )
    .filter(isAbsolute)
    .join(delimiter);
  const executable = path && Bun.which("kitshn", { PATH: path });
  check(executable, "Install Kitshn and join this computer to your server.");
  return { executable, path };
}
const opLimits = { timeout: 20000, maxBuffer: 16 * 1024 * 1024 };
function command(name: string, strong: boolean) {
  return ["op", name, "--input", "-", ...(strong ? ["--passkey"] : [])];
}

// Listing a narrow store can include readable plain values. The catalog
// chooses when to request it and keeps only the key and type.
type ReadResult = {
  "state.read": import("./sharing").MapState;
  "deploy.context": { stores: import("./catalog").Stores };
  "secrets.list": { keys: { key: string; secret: boolean }[] };
  "values.read": { value: string };
};
export function lookup<K extends keyof ReadResult>(
  name: K,
  strong: boolean,
  ...args: K extends "secrets.list"
    ? [{ cardId: string }]
    : K extends "values.read"
      ? [{ cardId: string; key: string }]
      : []
): Promise<ReadResult[K]> {
  checkSettings();
  const { executable, path } = kitshn();
  return new Promise((resolve, reject) => {
    const child = execFile(
      executable,
      command(name, strong),
      { ...opLimits, env: { ...process.env, PATH: path } },
      (error, stdout, stderr) => {
        try {
          resolve(
            decode(name, strong, {
              stdout,
              stderr,
              status: error ? (error.code ?? null) : 0,
              error:
                error && typeof error.code !== "number" ? error : undefined,
            }),
          );
        } catch (failure) {
          reject(failure);
        }
      },
    );
    child.stdin?.on("error", () => {}).end(JSON.stringify(args[0] ?? {}));
  });
}

export function op(name: string, input: object, strong = passkey) {
  checkSettings();
  const { executable, path } = kitshn();
  const proc = spawnSync(executable, command(name, strong), {
    input: JSON.stringify(input),
    env: { ...process.env, PATH: path },
    encoding: "utf8",
    ...opLimits,
  });
  return decode(name, strong, proc);
}
function decode(
  name: string,
  strong: boolean,
  proc: {
    status: number | string | null;
    stderr: string;
    stdout: string;
    error?: Error;
  },
) {
  if (proc.status === 3) {
    const link = proc.stderr?.match(
      /https:\/\/[a-z0-9.-]+(?::\d+)?\/ask\/[a-z0-9_-]+/i,
    )?.[0];
    throw new ApprovalPending(
      "Waiting for Kitshn approval. " + (link ?? "Check your Kitshn requests."),
    );
  }
  if (proc.status !== 0) {
    const reason = proc.stderr ?? "";
    if (
      reason.includes("login --server") ||
      reason.includes("no kitshn server named")
    )
      throw new Problem("Join this computer to a Kitshn server first.");
    if (reason.includes("login --passkey")) throw new LoginRequired("passkey");
    if (
      reason.includes("not signed in to") ||
      reason.includes("your kitshn login to")
    )
      throw new LoginRequired(strong ? "passkey" : "login");
    if (proc.error)
      throw new KitshnUnavailable(
        "Kitshn did not respond. Check your connection and retry.",
      );
    // Kitshn refuses a narrow list when there are no matching keys.
    // Keep that case separate from transport failures.
    if (name === "secrets.list" && reason.includes("(refused)"))
      throw new Problem("Kitshn declined to list this card.");
    throw new KitshnUnavailable(
      strong
        ? "Check your Kitshn passkey session and card access."
        : "Check your Kitshn connection and card access.",
    );
  }
  const result = JSON.parse(proc.stdout);
  if (strong && name === "state.read") {
    const viewer = result.members?.find(
      (m: { id: string }) => m.id === result.viewer?.memberId,
    );
    check(
      viewer?.verifier === "person",
      "Passkeys require a personal Kitshn session. Check which Member is active.",
    );
  }
  return result;
}
export function connection() {
  checkSettings();
  check(!managed, "Use the Kitshn vault directly.");
  if (!cardId) {
    check(!passkey, "Set KITPASS_CARD for Kitshn passkey operations.");
    return store((write) =>
      request(
        origin,
        write,
        origin.startsWith("https:")
          ? process.env.KITPASS_ACCESS_TOKEN
          : undefined,
      ),
    );
  }
  return store(async (write) => {
    const input = {
      cardId,
      key: "kitpass",
      ...(write ? { value: write.box, ifVersion: write.version } : {}),
    };
    const data = op(write ? "site.kv_set" : "site.kv_get", input);
    if (!write && data?.version === 0 && data.value === null)
      return {
        status: 404,
        data: { error: { code: "not-found", message: "No key kitpass." } },
      };
    return { status: 200, data };
  });
}

function slot(box: DeviceBox) {
  const scope = cardId
    ? ["card", process.env.KITSHN_SERVER ?? "", cardId]
    : ["site", origin];
  return {
    service: "com.kitshn.kitpass",
    name: new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([...scope, box.id]))
      .digest("hex"),
  };
}
export async function trust(vault: Vault) {
  check(vault.box.format === 2, "Choose a device vault.");
  try {
    const options = slot(vault.box);
    await Bun.secrets.set({ ...options, value: vault.key });
    if ((await Bun.secrets.get(options)) !== vault.key) throw Error();
  } catch {
    throw new Problem("Unlock the OS credential store and try again.");
  }
}
export async function openDevice(box: DeviceBox) {
  let key;
  try {
    key = await Bun.secrets.get(slot(box));
  } catch {
    throw new Problem("Unlock the OS credential store and try again.");
  }
  check(key, "Link this device with the recovery key first.");
  return unlock(box, key, "session");
}
