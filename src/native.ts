import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";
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
) {
  check(
    idPattern.test(card) &&
      (!shares || (idPattern.test(shares) && card !== shares)),
    "Use separate card IDs for your site and shared logins.",
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(configFile, JSON.stringify({ card, shares, passkey }), {
    mode: 0o600,
  });
}
function config(): {
  invalid?: boolean;
  card?: string;
  shares?: string;
  passkey?: boolean;
} {
  if (
    process.env.KITPASS_CARD ||
    process.env.KITPASS_URL ||
    !existsSync(configFile)
  )
    return {};
  try {
    const raw = JSON.parse(readFileSync(configFile, "utf8"));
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
export const shares = process.env.KITPASS_SHARES || settings.shares;
export const daemon = !!cardId;
const origin = endpoint(process.env.KITPASS_URL ?? "http://127.0.0.1:18787");
const passkey = process.env.KITPASS_PASSKEY === "1" || settings.passkey;
export const route = cardId ? "Kitshn card · " + cardId : new URL(origin).host;

function checkSettings() {
  check(
    process.env.KITPASS_PASSKEY === undefined ||
      ["0", "1"].includes(process.env.KITPASS_PASSKEY),
    "KITPASS_PASSKEY must be 0 or 1.",
  );
  check(!settings.invalid, "Set up Kitshn with kitpass connect.");
}
// The joined CLI owns Kitshn credentials. Never echo its output or put input in argv.
export function op(name: string, input: object) {
  checkSettings();
  const path = (process.env.PATH ?? "")
    .split(delimiter)
    .filter(isAbsolute)
    .join(delimiter);
  const executable =
    (path && Bun.which("kitshn", { PATH: path })) ||
    join(homedir(), ".local/bin/kitshn");
  const proc = spawnSync(
    executable,
    ["op", name, "--input", "-", ...(passkey ? ["--passkey"] : [])],
    {
      input: JSON.stringify(input),
      encoding: "utf8",
      timeout: 20000,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (proc.status === 3) {
    const link = proc.stderr?.match(
      /https:\/\/[a-z0-9.-]+(?::\d+)?\/ask\/[a-z0-9_-]+/i,
    )?.[0];
    throw new Problem(
      "Waiting for Kitshn approval. " + (link ?? "Check your Kitshn requests."),
    );
  }
  if (proc.status !== 0)
    throw new Problem(
      passkey || proc.stderr?.includes("login --passkey")
        ? "Run kitshn login --passkey and check the card grant."
        : "Check kitshn login and the card grant. Reload before you retry.",
    );
  return JSON.parse(proc.stdout);
}
export function connection() {
  checkSettings();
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
