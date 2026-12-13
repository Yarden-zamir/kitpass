import { check, Problem, validate, type Login, fileLimit } from "./model";

const utf8 = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
function encode(bytes: Bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const decode = (input: string) =>
  Uint8Array.from(atob(input), (c) => c.charCodeAt(0));
async function master(password: string, salt: Bytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
      key,
      256,
    ),
  );
}
function aes(raw: Bytes) {
  check(raw.length === 32, "Invalid key.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
type Context =
  | "master"
  | "recovery"
  | "logins"
  | `device/${string}/${"recovery" | "logins"}`
  | `device/${string}/logins/${string}`;
function params(context: Context, iv: Bytes) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: utf8.encode("kitpass/v1/" + context),
  };
}
async function seal(key: Bytes, context: Context, data: Bytes) {
  const nonce = random(12);
  const body = await crypto.subtle.encrypt(
    params(context, nonce),
    await aes(key),
    data,
  );
  return encode(new Uint8Array([...nonce, ...new Uint8Array(body)]));
}
async function open(key: Bytes, context: Context, box: string) {
  const data = decode(box);
  return new Uint8Array(
    await crypto.subtle.decrypt(
      params(context, data.slice(0, 12)),
      await aes(key),
      data.slice(12),
    ),
  );
}
export type DeviceBox = {
  format: 2;
  bound?: true;
  id: string;
  recovery: string;
  logins: string;
};
export type Envelope =
  | DeviceBox
  | {
      format: 1;
      salt: string;
      master: string;
      recovery: string;
      logins: string;
    };
export type Vault = { box: Envelope; key: string; items: Login[] };
export const maxValue = 256 * 1024;
export const managedBackupLimit = 12 * 1024 * 1024;
export function envelope(value: unknown, limit = maxValue): Envelope {
  const box = value as Envelope;
  check(
    ((box?.format === 1 &&
      Object.keys(box).length === 5 &&
      [box.salt, box.master, box.recovery, box.logins].every(
        (s) => typeof s === "string",
      ) &&
      box.salt.length === 24 &&
      box.master.length === 80) ||
      (box?.format === 2 &&
        (box.bound === true
          ? Object.keys(box).length === 5
          : !Object.hasOwn(box, "bound") && Object.keys(box).length === 4) &&
        typeof box.id === "string" &&
        /^[a-f0-9]{32}$/.test(box.id) &&
        typeof box.logins === "string" &&
        typeof box.recovery === "string")) &&
      box.recovery.length === 80 &&
      utf8.encode(JSON.stringify(box)).length <= limit,
    "Unsupported or damaged Kitpass vault.",
  );
  try {
    for (const field of [
      box.logins,
      box.recovery,
      ...(box.format === 1 ? [box.salt, box.master] : []),
    ]) {
      if (btoa(atob(field)) !== field) throw Error();
    }
    if (
      box.logins.length < 40 ||
      (box.format === 1 && atob(box.salt).length !== 16)
    )
      throw Error();
  } catch {
    throw new Problem("Unsupported or damaged Kitpass vault.");
  }
  return box;
}
function loginContext(box: Envelope): Context {
  if (box.format === 1) return "logins";
  return box.bound
    ? `device/${box.id}/logins/${box.recovery}`
    : `device/${box.id}/logins`;
}
export function backup(text: string, limit = maxValue) {
  try {
    return envelope(JSON.parse(text), limit);
  } catch {
    throw new Problem("Choose a valid encrypted Kitpass backup.");
  }
}
export async function save(
  vault: Vault,
  items: Login[],
  limit = maxValue,
): Promise<Vault> {
  validate(items);
  const plain = utf8.encode(JSON.stringify(items));
  check(plain.length <= fileLimit, "The uncompressed vault exceeds 8 MiB.");
  const compressed = new Blob([plain])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const logins = await seal(
    decode(vault.key),
    loginContext(vault.box),
    new Uint8Array(await new Response(compressed).arrayBuffer()),
  );
  const box = { ...vault.box, logins };
  check(
    JSON.stringify(box).length <= limit,
    "The encrypted vault exceeds Kitshn’s 256 KiB limit. Save fewer logins.",
  );
  return { ...vault, items, box };
}
export async function createDevice(items: Login[] = [], limit = maxValue) {
  const key = random(32),
    recovery = random(32),
    id = crypto.randomUUID().replaceAll("-", "");
  const box: DeviceBox = {
    format: 2,
    bound: true,
    id,
    recovery: await seal(recovery, `device/${id}/recovery`, key),
    logins: "",
  };
  return {
    vault: await save({ box, key: encode(key), items }, items, limit),
    code: encode(recovery),
  };
}
export async function create(password: string, items: Login[] = []) {
  check(
    password.length >= 14,
    "Use at least 14 characters for the master password.",
  );
  const salt = random(16),
    key = random(32),
    recovery = random(32);
  const box: Envelope = {
    format: 1,
    salt: encode(salt),
    master: await seal(await master(password, salt), "master", key),
    recovery: await seal(recovery, "recovery", key),
    logins: "",
  };
  return {
    vault: await save({ box, key: encode(key), items }, items),
    code: encode(recovery),
  };
}
export async function unlock(
  box: Envelope,
  input: string,
  mode: "master" | "recovery" | "session" = "master",
): Promise<Vault> {
  try {
    let key: Bytes;
    if (mode === "session") key = decode(input);
    else if (mode === "recovery")
      key = await open(
        decode(input.trim()),
        box.format === 2 ? `device/${box.id}/recovery` : "recovery",
        box.recovery,
      );
    else {
      check(box.format === 1, "Use Kitshn to unlock this vault.");
      key = await open(
        await master(input, decode(box.salt)),
        "master",
        box.master,
      );
    }
    const compressed = await open(key, loginContext(box), box.logins);
    const plain = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    const reader = plain.getReader();
    let length = 0;
    const parts: Bytes[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > fileLimit) {
        await reader.cancel();
        throw new Problem("Vault is too large.");
      }
      parts.push(value);
    }
    const items = JSON.parse(await new Blob(parts).text());
    validate(items);
    return { box, items, key: encode(key) };
  } catch {
    throw new Problem(
      box.format === 2
        ? "Cannot unlock this vault. Check the recovery key or link this device again."
        : "Cannot unlock this vault. Check the password or recovery key and the vault contents.",
    );
  }
}
