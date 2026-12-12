import { check, Problem } from "./model";
import { unlock, type DeviceBox, type Vault } from "./vault";
import { server } from "./browser";

// Keep the device wrapper in this origin's IndexedDB. It cannot be exported as key bytes.
type Binding = {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  sealed: ArrayBuffer;
};
async function binding(
  box: DeviceBox,
  principal: string,
  value?: Binding,
): Promise<Binding | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("kitpass.devices", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("keys", value ? "readwrite" : "readonly");
      const store = tx.objectStore("keys");
      const id = [server, principal, box.id];
      const request = value ? store.put(value, id) : store.get(id);
      tx.oncomplete = () => resolve(value ?? request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
function params(
  box: DeviceBox,
  principal: string,
  iv: Uint8Array<ArrayBuffer>,
) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: new TextEncoder().encode(
      JSON.stringify([server, principal, box.id]),
    ),
  };
}
export async function trust(vault: Vault, principal: string) {
  check(vault.box.format === 2, "Choose a device vault.");
  try {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      params(vault.box, principal, iv),
      key,
      new TextEncoder().encode(vault.key),
    );
    await binding(vault.box, principal, { key, iv, sealed });
  } catch {
    throw new Problem("Allow local storage to link this browser.");
  }
}
export async function openDevice(box: DeviceBox, principal: string) {
  const item = await binding(box, principal);
  check(item, "Use your recovery key to link this browser.");
  const raw = await crypto.subtle.decrypt(
    params(box, principal, item.iv),
    item.key,
    item.sealed,
  );
  return unlock(box, new TextDecoder().decode(raw), "session");
}
