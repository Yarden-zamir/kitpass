import { describe, test, expect } from "bun:test";
import {
  site,
  secure,
  endpoint,
  generate,
  preview,
  merge,
  login,
  search,
  validate,
} from "../src/model";
import { backup, create, save, unlock } from "../src/vault";
import { store } from "../src/kitshn";

const entry = login({
  id: "id",
  name: "Fixture",
  origin: "https://EXAMPLE.invalid:443/sign-in?query=discard",
  username: "tester",
  password: "synthetic-value",
  note: "private note",
  favorite: true,
});
const pass = "a disposable test phrase";
describe("Vault format", () => {
  test("password, recovery and session keys decrypt the same ciphertext", async () => {
    const { vault, code } = await create(pass, [entry]);
    const text = JSON.stringify(vault.box);
    for (const secret of [
      pass,
      code,
      vault.key,
      ...Object.values(entry).filter(
        (s) => typeof s === "string" && s.length > 4,
      ),
    ])
      expect(text.includes(String(secret))).toBe(false);
    for (const [input, mode] of [
      [pass, "master"],
      [code, "recovery"],
      [vault.key, "session"],
    ] as const) {
      expect((await unlock(backup(text), input, mode)).items).toEqual([entry]);
    }
    const next = await save(vault, vault.items);
    expect(next.box.logins).not.toBe(vault.box.logins);
    expect(next.box.master).toBe(vault.box.master);
  });
  test("wrong passwords, edits and old keys fail closed", async () => {
    const { vault, code } = await create(pass, [entry]);
    await expect(unlock(vault.box, "incorrect")).rejects.toThrow(
      "Cannot unlock",
    );
    const damaged = {
      ...vault.box,
      logins:
        (vault.box.logins[0] === "X" ? "Y" : "X") + vault.box.logins.slice(1),
    };
    await expect(unlock(damaged, code, "recovery")).rejects.toThrow(
      "Cannot unlock",
    );
    const next = await create(pass + "!", vault.items);
    await expect(unlock(next.vault.box, code, "recovery")).rejects.toThrow(
      "Cannot unlock",
    );
    await expect(unlock(next.vault.box, vault.key, "session")).rejects.toThrow(
      "Cannot unlock",
    );
    expect(() => backup('{"format":2}')).toThrow("valid encrypted");
    await expect(create("short")).rejects.toThrow("14");
  });
  test("rejects oversized changes before a write", async () => {
    const { vault } = await create(pass, [entry]);
    const noisy = Array.from({ length: 12 }, () =>
      crypto.getRandomValues(new Uint8Array(30000)).toBase64(),
    ).join("");
    await expect(save(vault, [{ ...entry, note: noisy }])).rejects.toThrow(
      "256 KiB",
    );
    expect(vault.items).toEqual([entry]);
  });
});
describe("Accounts", () => {
  test("origin includes scheme and nonstandard port", () => {
    expect(entry.origin).toBe("https://example.invalid");
    expect(site("https://example.invalid:8443/x")).toBe(
      "https://example.invalid:8443",
    );
    expect(secure("http://example.invalid")).toBe(false);
    expect(secure("http://127.0.0.1:3000")).toBe(true);
    for (const value of [
      "https://someone@example.invalid",
      "data:text/plain,secret",
      "javascript:void(0)",
      "file:///local",
    ])
      expect(() => site(value)).toThrow();
    for (const value of [
      "http://example.invalid",
      "https://example.invalid/path",
      "https://example.invalid/?token",
    ])
      expect(() => endpoint(value)).toThrow();
    expect(() => validate([entry, { ...entry, id: "other" }])).toThrow(
      "already exists",
    );
    expect(search([entry], "synthetic-value")).toEqual([]);
    expect(search([entry], "NOTE")).toEqual([entry]);
  });
  test("generated passwords include the requested character groups", () => {
    for (const length of [12, 24, 128]) {
      for (const symbols of [true, false]) {
        const value = generate(length, symbols);
        expect(value.length).toBe(length);
        for (const pattern of [/[a-z]/, /[A-Z]/, /[0-9]/])
          expect(value).toMatch(pattern);
        expect(/[^a-zA-Z0-9]/.test(value)).toBe(symbols);
      }
    }
    for (const length of [11, 129, NaN, 13.5])
      expect(() => generate(length)).toThrow();
  });
  test("CSV preserves quotes, Unicode, spaces, newlines and favorite status", () => {
    const plan = preview(
      '\ufeffname,url,username,password,note\r\n"Demo, 1",https://example.invalid/path,tester," update ","a\nb"\r\n新,https://other.invalid,x,"a""b",\r\nRepeat,https://other.invalid,x,ignored,\r\nBad,file:///no,x,invalid,',
      [entry],
    );
    expect(plan.updates).toEqual([
      { ...entry, name: "Demo, 1", password: " update ", note: "a\nb" },
    ]);
    expect(plan.repeated).toEqual([4]);
    expect(plan.invalid).toEqual([5]);
    expect(plan.additions[0]).toMatchObject({ name: "新", password: 'a"b' });
    expect(merge([entry], plan, false)).toEqual([entry, ...plan.additions]);
    expect(merge([entry], plan, true)).toEqual([
      ...plan.updates,
      ...plan.additions,
    ]);
    expect(() => preview("name,password\nx,y", [])).toThrow("CSV");
    expect(() => preview('name,url,username,password\nx,"bad', [])).toThrow(
      "Invalid CSV",
    );
  });
  test("Bitwarden export matches a saved entry by origin and username", () => {
    const plan = preview(
      "login_uri,login_username,login_password\nhttps://example.invalid/a,tester,synthetic-value",
      [entry],
    );
    expect(plan.same).toEqual([entry]);
    expect(plan.updates).toHaveLength(0);
  });
});
test("Kitshn conflicts, missing grants and invalid replies never become empty vaults", async () => {
  for (const status of [401, 403, 404, 409, 413, 429, 500, 200]) {
    await expect(
      store(async () => ({ status, data: null }))(),
    ).rejects.toThrow();
  }
  expect(
    await store(async () => ({
      status: 404,
      data: { error: { code: "not-found", message: "No key kitpass." } },
    }))(),
  ).toEqual({ box: null, version: 0 });
});
