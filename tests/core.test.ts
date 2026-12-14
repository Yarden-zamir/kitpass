import themes from "../themes.json";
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
import {
  managedBackupLimit,
  backup,
  create,
  createDevice,
  save,
  unlock,
} from "../src/vault";
import { store, update, request } from "../src/kitshn";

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
  test("managed backups can exceed the site record limit", async () => {
    const items = Array.from({ length: 16 }, (_, i) => ({
      ...entry,
      id: String(i),
      username: String(i),
      note: Buffer.from(crypto.getRandomValues(new Uint8Array(18000))).toString(
        "base64",
      ),
    }));
    const { vault, code } = await createDevice(items, managedBackupLimit);
    const text = JSON.stringify(vault.box);
    expect(text.length).toBeGreaterThan(256 * 1024);
    expect(() => backup(text)).toThrow();
    expect(
      (await unlock(backup(text, managedBackupLimit), code, "recovery")).items,
    ).toEqual(items);
  });
  test("device keys require the right vault and authenticated ciphertext", async () => {
    const { vault, code } = await createDevice([entry]);
    const snapshot = JSON.stringify(vault.box);
    expect(Object.keys(vault.box).sort()).toEqual([
      "bound",
      "format",
      "id",
      "logins",
      "recovery",
    ]);
    for (const secret of [vault.key, code, entry.password, entry.origin])
      expect(snapshot.includes(secret)).toBe(false);
    expect((await unlock(backup(snapshot), code, "recovery")).items).toEqual([
      entry,
    ]);
    expect((await unlock(vault.box, vault.key, "session")).items).toEqual([
      entry,
    ]);
    const next = await createDevice(vault.items);
    await expect(
      unlock(
        { ...vault.box, recovery: next.vault.box.recovery },
        vault.key,
        "session",
      ),
    ).rejects.toThrow("Cannot unlock");
    expect(() =>
      backup(JSON.stringify({ ...vault.box, logins: vault.box.logins + " " })),
    ).toThrow("valid encrypted");
    await expect(unlock(next.vault.box, code, "recovery")).rejects.toThrow(
      "Cannot unlock",
    );
    await expect(unlock(next.vault.box, vault.key, "session")).rejects.toThrow(
      "Cannot unlock",
    );
    await expect(
      unlock({ ...vault.box, logins: next.vault.box.logins }, code, "recovery"),
    ).rejects.toThrow("Cannot unlock");
    expect(() =>
      backup(JSON.stringify({ ...vault.box, id: "invalid" })),
    ).toThrow("valid encrypted");
    expect(() => backup(JSON.stringify({ ...vault.box, master: "" }))).toThrow(
      "valid encrypted",
    );
  });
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
    expect(next.box.format === 1 && next.box.master).toBe(
      vault.box.format === 1 && vault.box.master,
    );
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
    expect(() => preview("url,user,password,login_password", [])).toThrow(
      "only one password",
    );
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

function luminance(hex: string) {
  const linear = [1, 3, 5].map((i) => {
    const x = parseInt(hex.slice(i, i + 2), 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
for (const theme of Object.values(themes)) {
  for (const mode of ["light", "dark"] as const) {
    test(theme.label + " " + mode + " text contrast", () => {
      const colors = theme[mode];
      const checkPair = (fg: string, bg: string) => {
        const a = luminance(fg),
          b = luminance(bg);
        expect(
          (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          fg + " on " + bg,
        ).toBeGreaterThanOrEqual(4.5);
      };
      for (const bg of [colors.surface, colors.canvas, colors.raised]) {
        checkPair(colors.ink, bg);
        checkPair(colors.muted, bg);
      }
      checkPair(colors["select-fg"], colors.select);
      checkPair(colors["accent-fg"], colors.accent);
      checkPair(colors["error-fg"], colors["error-surface"]);
      for (const bg of [
        colors.green,
        colors.yellow,
        colors.pink,
        colors["toggle-on"],
      ])
        checkPair("#000000", bg);
    });
  }
}

test("rejects another account or snapshot at the same version before writing", async () => {
  const { vault } = await createDevice([entry]);
  const before = { version: 4, principal: "one", box: vault.box };
  for (const next of [
    { ...before, principal: "two" },
    {
      ...before,
      box: {
        ...before.box,
        recovery: (await createDevice()).vault.box.recovery,
      },
    },
  ]) {
    let writes = 0;
    await expect(
      update(
        async (write) => {
          if (write) writes++;
          return next;
        },
        before,
        vault.box,
      ),
    ).rejects.toThrow("account or vault changed");
    expect(writes).toBe(0);
  }
});
test("personal and card writes verify the principal and passkey before KV", async () => {
  const requests: string[] = [];
  const { vault } = await createDevice();
  let principal = "one",
    passkey = false;
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      requests.push(req.method + " " + path);
      if (path === "/_kitshn/me")
        return Response.json({
          principalId: principal,
          signedIn: true,
          canUse: true,
          passkey,
        });
      return Response.json({ version: 1, value: vault.box });
    },
  });
  try {
    const origin = fixture.url.origin;
    const write = { version: 0, principal: "one", box: vault.box };
    expect((await request(origin, write, null, true, true)).status).toBe(403);
    passkey = true;
    principal = "two";
    expect((await request(origin, write)).status).toBe(403);
    expect(requests).toEqual(["GET /_kitshn/me", "GET /_kitshn/me"]);
    principal = "one";
    for (const card of [true, false])
      expect((await request(origin, write, null, card, true)).status).toBe(200);
    expect(requests.slice(2)).toEqual([
      "GET /_kitshn/me",
      "PUT /_kitshn/kv/kitpass",
      "GET /_kitshn/me",
      "PUT /_kitshn/kv/me/kitpass",
    ]);
  } finally {
    fixture.stop(true);
  }
});

import { contactChoices, fieldName } from "../src/contact";
import type { Entry } from "../src/catalog";
describe("Contact form suggestions", () => {
  const item = (
    key: string,
    card = "Home",
    access: Entry["access"] = "Copy",
    kind: Entry["kind"] = "value",
  ): Entry => ({
    key,
    kind,
    access,
    protected: false,
    cardId: card,
    card,
    room: "Personal",
  });
  test("matches unique names within one card, skips duplicates and restricted keys", () => {
    const choices = contactChoices(
      [
        "email",
        "address-level2",
        "tel",
        "name",
        "family-name",
        "postal-code",
        "given-name",
      ],
      [
        item("WORK_EMAIL", "Work"),
        item("CITY", "Work", "Ask"),
        item("HOME_CITY"),
        item("EMAIL"),
        item("EMAIL_ADDRESS"),
        item("PHONE", "Home", "Copy", "secret"),
        item("FULL_NAME", "Home", "Passkey"),
        item("FIRST_NAME"),
        item("LAST_NAME"),
        item("ZIP_CODE"),
        item("TEL", "Empty", "View only"),
      ],
    );
    expect(choices.map((c) => [c.label, c.mapping])).toEqual([
      [
        "Personal / Home",
        {
          "address-level2": "HOME_CITY",
          "given-name": "FIRST_NAME",
          "family-name": "LAST_NAME",
          "postal-code": "ZIP_CODE",
        },
      ],
      ["Personal / Work", { email: "WORK_EMAIL" }],
    ]);
    expect(choices[0].items.map((i) => i.key)).not.toContain("PHONE");
    expect(fieldName("address-level2")).toBe("City");
  });
  test("a contact qualifier only suggests keys from that context", () => {
    const usage = { email: "work", tel: "home" } as const;
    const fields = Object.keys(usage);
    const items = [item("HOME_EMAIL"), item("EMAIL"), item("WORK_TEL")];
    expect(contactChoices(fields, items, usage)[0].mapping).toEqual({});
    items.push(item("WORK_EMAIL"), item("HOME_PHONE"));
    expect(contactChoices(fields, items, usage)[0].mapping).toEqual({
      email: "WORK_EMAIL",
      tel: "HOME_PHONE",
    });
    expect(fieldName("email", "work")).toBe("Work email");
  });
});
