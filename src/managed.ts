// A login is a Kitshn secret. Only its main key ever receives a Kitpass Wire.
import {
  check,
  fileLimit,
  login,
  message,
  Problem,
  search,
  validate,
  type Login,
} from "./model";
import { managed, op, passkey } from "./native";
import {
  identity,
  cardName,
  context,
  keyPattern,
  readers,
  grantsLogin,
  type MapState,
} from "./sharing";
import { backup, createDevice, unlock, managedBackupLimit } from "./vault";

const restoreKey = "KITPASS_RESTORE";
export const loginId = () =>
  "KITPASS_" + crypto.randomUUID().replaceAll("-", "").toUpperCase();
const privateKey = (id: string) => "KITPASS_PRIVATE_" + id.slice(8);
const backupKey = (id: string) => "KITPASS_BACKUP_" + id.toUpperCase();
const digest = (data: unknown) =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify(data)).digest("hex");
export function authority(viewer?: string, state?: MapState, strong = passkey) {
  check(managed, "Connect a Kitshn vault with kitpass connect.");
  const { map, card, wires } = context(state);
  check(
    !viewer || viewer === identity(map),
    "Kitshn account changed. Refresh and review access.",
  );
  const owner = card.grants.some(
    (g) =>
      g.leafId === map.viewer.memberId &&
      g.level === "control" &&
      g.ops === null &&
      g.asks === null &&
      (g.endsAt === null || g.endsAt > Date.now()) &&
      (!g.needsPasskey || strong),
  );
  check(
    owner ||
      card.grants.some(
        (g) =>
          g.leafId === map.viewer.memberId &&
          g.ops !== null &&
          grantsLogin(g) &&
          (!g.needsPasskey || strong),
      ),
    "Check the vault grant and your Kitshn passkey session.",
  );
  const scope = digest([
    identity(map),
    card.id,
    strong,
    owner,
    readers(card),
    card.grants.filter((g) => g.leafId === map.viewer.memberId),
  ]);
  return {
    scope,
    owner,
    granted: new Set(
      [...wires, ...card.grants]
        .filter((g) => g.endsAt === null || g.endsAt > Date.now())
        .flatMap((g) => g.ops ?? []),
    ),
    name: cardName(card),
    member: map.viewer.memberId,
    readers: readers(card).map((g) => g.name),
  };
}
function listKeys() {
  const { keys } = op("secrets.list", { cardId: managed }) as {
    keys: {
      key: string;
      secret: boolean;
      allowInPreviews: boolean;
      previewOverride: boolean;
    }[];
  };
  check(
    keys.every(
      (k) =>
        !k.key.startsWith("KITPASS_") ||
        (k.secret && k.allowInPreviews === false && !k.previewOverride),
    ),
    "Disable previews and remove preview overrides for every Kitpass key.",
  );
  return new Set(keys.filter((k) => k.secret).map((k) => k.key));
}
export function snapshot(viewer?: string, expectedScope?: string) {
  const auth = authority(viewer);
  check(
    !expectedScope || expectedScope === auth.scope,
    "Kitshn access changed. Unlock again.",
  );
  const keys = auth.owner ? listKeys() : new Set<string>();
  const ids = [...keys].filter((id) => keyPattern.test(id)).sort();
  const names = ids.flatMap((id) =>
    keys.has(privateKey(id)) ? [id, privateKey(id)] : [id],
  );
  if (keys.has(restoreKey)) names.push(restoreKey);
  const values: Record<string, string> = Object.create(null);
  for (let i = 0; i < names.length; i += 64) {
    const batch = names.slice(i, i + 64);
    const result = op("secrets.inject", { cardId: managed, keys: batch });
    check(result.offlineCacheTtlMs === null, "Disable offline caching first.");
    for (const key of batch) {
      check(
        result.secretKeys?.includes(key) &&
          typeof result.values?.[key] === "string",
        "Login unavailable. Refresh Kitshn access.",
      );
      values[key] = result.values[key];
    }
  }
  const items = ids.map((id) => {
    try {
      const data = JSON.parse(values[id]);
      const extra = values[privateKey(id)];
      const flags = extra ? JSON.parse(extra) : { note: "", favorite: false };
      return login({ ...data, id, note: flags.note, favorite: flags.favorite });
    } catch {
      throw new Problem(
        "Invalid login or private fields for " +
          id +
          ". Check this key in Kitshn.",
      );
    }
  });
  validate(items);
  return {
    ...auth,
    items,
    restore: values[restoreKey],
    stamp: digest([auth.scope, values]),
    keys,
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
// A login's site, account and password live together. On the common path
// Kitshn checks the caller and reads one login, never the whole vault.
export function readLogin(
  id: string,
  selected?: {
    scope?: string;
    account?: Pick<Login, "name" | "origin" | "username">;
  },
) {
  const auth = authority();
  check(
    auth.owner &&
      keyPattern.test(id) &&
      (!selected || selected.scope === auth.scope),
    "Vault access changed. Refresh your logins.",
  );
  // Kitshn exposes preview overrides only in the key list.
  check(listKeys().has(id), "This login is unavailable. Refresh your logins.");
  const { value } = op("secrets.read", { cardId: managed, key: id });
  let item: Login;
  try {
    item = login({ ...JSON.parse(value), id, note: "", favorite: false });
  } catch {
    throw new Problem("This login is unavailable. Refresh your logins.");
  }
  if (selected) {
    const shown = selected.account;
    check(
      shown &&
        item.name === shown.name &&
        item.origin === shown.origin &&
        item.username === shown.username,
      "Login changed. Refresh your logins.",
    );
  }
  return item;
}
export function summary(state: Snapshot) {
  return {
    managed: true as const,
    restoring: !!state.restore,
    scope: state.scope,
    stamp: state.stamp,
    owner: state.owner,
    name: state.name,
    member: state.member,
    readers: state.readers,
    passkey,
    items: search(state.items, "").map(({ password, ...rest }) => ({
      ...rest,
      note: "",
    })),
  };
}
export function current(stamp: string) {
  const state = snapshot();
  check(
    state.stamp === stamp,
    "Kitshn access or logins changed. Lock and reopen the vault.",
  );
  return state;
}
export function accessLost(stamp: string | undefined) {
  if (!stamp) return true;
  try {
    current(stamp);
    return false;
  } catch {
    return true;
  }
}
function set(key: string, value: string) {
  op("secrets.set", { cardId: managed, key, value, preview: false });
}
function remove(key: string) {
  op("secrets.delete", { cardId: managed, key, preview: false });
}
function fields({ name, origin, username, password }: Login) {
  return JSON.stringify({ name, origin, username, password });
}
const flags = ({ note, favorite }: Login) => JSON.stringify({ note, favorite });
export function commitManaged(before: Snapshot, next: Login[]) {
  check(
    !before.restore,
    "Resume the interrupted restore with the same backup first.",
  );
  return writeLogins(before, next);
}
function writeLogins(before: Snapshot, next: Login[]) {
  check(before.owner, "You need control of this vault to save logins.");
  validate(next);
  check(
    new TextEncoder().encode(JSON.stringify(next)).length <= fileLimit,
    "A managed vault supports up to 8 MiB of login data.",
  );
  const old = new Map(before.items.map((e) => [e.id, e]));
  const writes: { key: string; value?: string }[] = [];
  const changedAccount = new Set<string>();
  for (const entry of next) {
    const previous = old.get(entry.id);
    check(keyPattern.test(entry.id), "Invalid Kitpass login ID.");
    if (
      !previous ||
      previous.origin !== entry.origin ||
      previous.username !== entry.username
    )
      changedAccount.add(entry.id);
    if (!previous || fields(entry) !== fields(previous)) {
      writes.push({ key: entry.id, value: fields(entry) });
    }
    if (
      previous ? flags(entry) !== flags(previous) : entry.note || entry.favorite
    )
      writes.push({ key: privateKey(entry.id), value: flags(entry) });
    old.delete(entry.id);
  }
  for (const { id } of old.values()) {
    changedAccount.add(id);
    if (before.keys.has(privateKey(id))) writes.push({ key: privateKey(id) });
    writes.push({ key: id });
  }
  check(
    writes.every((w) => !w.value || w.value.length <= 32768),
    "Each login and private note must fit Kitshn’s 32 KiB limit.",
  );
  const fresh = current(before.stamp);
  check(
    fresh.owner &&
      ![...changedAccount].some((id) =>
        fresh.granted.has("secrets.read." + id),
      ),
    "Revoke this login’s Wires before you delete it or change its website or username.",
  );
  let completed = 0;
  try {
    for (const w of writes) {
      if (w.value === undefined) remove(w.key);
      else set(w.key, w.value);
      completed++;
    }
    const after = snapshot();
    const actual = new Map(after.items.map((e) => [e.id, e]));
    check(
      after.scope === before.scope &&
        actual.size === next.length &&
        next.every((e) => {
          const item = actual.get(e.id);
          return item && fields(item) === fields(e) && flags(item) === flags(e);
        }),
      "Saved values changed.",
    );
    return after;
  } catch (error) {
    throw new Problem(
      "Save unconfirmed. " +
        completed +
        " of " +
        writes.length +
        " operations returned. Reload before retry. " +
        message(error),
    );
  }
}
export function imported(state: Snapshot, items: Login[]) {
  const ids = new Set(state.items.map((e) => e.id));
  return items.map((e) => (ids.has(e.id) ? e : { ...e, id: loginId() }));
}
export async function exportManaged(state: Snapshot, replyLimit?: number) {
  check(state.owner, "Only the vault owner can back up logins.");
  check(!state.restore, "Finish the interrupted restore first.");
  const { vault, code } = await createDevice(state.items, managedBackupLimit);
  check(vault.box.format === 2, "Cannot create backup.");
  if (replyLimit)
    check(
      Buffer.byteLength(JSON.stringify({ box: vault.box })) <= replyLimit,
      "This snapshot exceeds Chrome’s 1 MiB limit. Save it with Kitpass desktop.",
    );
  const key = backupKey(vault.box.id);
  current(state.stamp);
  set(key, code);
  check(
    op("secrets.read", { cardId: managed, key }).value === code,
    "Backup key unconfirmed. Check Kitshn Activity.",
  );
  return vault.box;
}
export function stopRestore(state: Snapshot) {
  check(state.owner && state.restore, "No interrupted restore.");
  current(state.stamp);
  remove(restoreKey);
  const saved = snapshot();
  check(
    !saved.restore && saved.scope === state.scope,
    "Reopen the vault and verify restore status.",
  );
  return saved;
}
export async function restoreManaged(state: Snapshot, text: string) {
  check(
    state.owner && (!state.items.length || !!state.restore),
    "Restore requires an empty Kitshn vault.",
  );
  const box = backup(text, managedBackupLimit);
  check(box.format === 2 && box.bound, "Choose a Kitshn-managed backup.");
  const { value } = op("secrets.read", {
    cardId: managed,
    key: backupKey(box.id),
  });
  const restored = await unlock(box, value, "recovery").catch(() => {
    throw new Problem("Check the encrypted backup and its key in Kitshn.");
  });
  // One random nonce per restore keeps new IDs stable across retries without reviving old grants.
  const marker =
    state.restore ?? JSON.stringify({ id: box.id, nonce: crypto.randomUUID() });
  let progress;
  try {
    progress = JSON.parse(marker);
  } catch {
    throw new Problem(
      "Damaged restore progress. Stop this restore and review the saved logins.",
    );
  }
  const { id, nonce } = progress ?? {};
  check(
    id === box.id && typeof nonce === "string" && nonce.length === 36,
    "Resume the interrupted restore with the same backup.",
  );
  const next = restored.items.map((e) => ({
    ...e,
    id: "KITPASS_" + digest([nonce, id, e.id]).slice(0, 32).toUpperCase(),
  }));
  const target = new Map(next.map((e) => [e.id, e]));
  check(
    state.items.every((item) => {
      const expected = target.get(item.id);
      return (
        expected &&
        fields(item) === fields(expected) &&
        (!state.keys.has(privateKey(item.id)) ||
          flags(item) === flags(expected))
      );
    }),
    "The vault changed during restore. Review the saved logins before you retry.",
  );
  if (!state.restore) {
    current(state.stamp);
    set(restoreKey, marker);
  }
  const pending = snapshot();
  check(
    pending.scope === state.scope &&
      pending.restore === marker &&
      digest(pending.items) === digest(state.items),
    "Restore changed. Reopen the vault.",
  );
  const saved = writeLogins(pending, next);
  check(saved.restore === marker, "Check restore status in Kitshn.");
  remove(restoreKey);
  return snapshot();
}
