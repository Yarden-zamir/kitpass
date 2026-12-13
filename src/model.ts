import { parse } from "csv-parse/browser/esm/sync";

export class Problem extends Error {}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Problem(message);
}
export function message(error: unknown) {
  return error instanceof Problem
    ? error.message
    : "Kitpass could not complete the request. Check the site and try again.";
}
export type Login = {
  id: string;
  name: string;
  origin: string;
  username: string;
  password: string;
  note: string;
  favorite: boolean;
};
export function site(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Problem("Enter a full website URL, such as https://example.com.");
  }
  check(
    !url.username &&
      !url.password &&
      ["https:", "http:"].includes(url.protocol),
    "Use an HTTP or HTTPS URL without credentials.",
  );
  return url.origin;
}
export function secure(value: string) {
  const url = new URL(site(value));
  return (
    url.protocol === "https:" ||
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  );
}
export function endpoint(value: string) {
  check(
    secure(value) && [site(value), site(value) + "/"].includes(value),
    "Use a secure Kitshn origin or local loopback address.",
  );
  return site(value);
}
export function login(data: Login): Login {
  const { id, name, origin, username, password, note, favorite } = data;
  check(
    [id, name, origin, username, password, note].every(
      (v) => typeof v === "string",
    ) && typeof favorite === "boolean",
    "Invalid login.",
  );
  check(id && name.trim() && password, "A title and password are required.");
  check(
    !/[\r\n]/.test(username + password + name),
    "A title, username or password cannot contain line breaks.",
  );
  return {
    id,
    name: name.trim(),
    origin: site(origin),
    username,
    password,
    note,
    favorite,
  };
}
export function validate(logins: Login[]) {
  check(Array.isArray(logins), "Invalid vault.");
  const ids = new Set(),
    accounts = new Set();
  for (const entry of logins) {
    const { id, origin, username } = login(entry);
    const account = JSON.stringify([origin, username]);
    check(entry.origin === origin && !ids.has(id), "Invalid vault.");
    check(
      !accounts.has(account),
      "This account already exists. Edit the saved login.",
    );
    ids.add(id);
    accounts.add(account);
  }
}
export type LoginSummary = Omit<Login, "password">;
export function search<T extends LoginSummary>(items: T[], query: string) {
  const q = query.trim().toLowerCase();
  return items
    .filter((item) =>
      [item.name, item.username, item.origin, item.note].some((s) =>
        s.toLowerCase().includes(q),
      ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}
export function generate(length = 24, symbols = true) {
  check(
    Number.isInteger(length) && length >= 12 && length <= 128,
    "Use 12 to 128 characters.",
  );
  const groups = [
    "abcdefghijkmnopqrstuvwxyz",
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "23456789",
  ];
  if (symbols) groups.push("!@#$%&*+-=?_");
  const alphabet = groups.join("");
  const limit = 256 - (256 % alphabet.length);
  for (;;) {
    let result = "";
    while (result.length < length) {
      for (const b of crypto.getRandomValues(new Uint8Array(length))) {
        if (b < limit) result += alphabet[b % alphabet.length];
        if (result.length === length) break;
      }
    }
    if (
      groups.every((group) => Array.from(result).some((c) => group.includes(c)))
    )
      return result;
  }
}
export const fileLimit = 8 * 1024 * 1024;
export type Plan = ReturnType<typeof preview>;
export type PlanSummary = {
  [K in keyof Plan]: Plan[K] extends Login[] ? LoginSummary[] : Plan[K];
};
export function preview(text: string, items: Login[]) {
  check(
    new TextEncoder().encode(text).length <= fileLimit,
    "Choose a CSV file under 8 MiB.",
  );
  let rows: string[][];
  try {
    rows = parse(text, { bom: true, skip_empty_lines: true });
  } catch {
    throw new Problem("Invalid CSV. Check quotes and column counts.");
  }
  const header = rows.shift()?.map((h) => h.toLowerCase().trim()) ?? [];
  const column = (...names: string[]) => {
    const found = header.filter((h) => names.includes(h));
    check(
      found.length <= 1,
      "Choose a CSV with only one " + names[0] + " column.",
    );
    return header.indexOf(found[0]);
  };
  const url = column("url", "website", "login_uri", "origin"),
    user = column("username", "login_username", "user"),
    pass = column("password", "login_password"),
    title = column("name", "title"),
    note = column("notes", "note", "extra");
  check(
    url >= 0 && user >= 0 && pass >= 0,
    "Choose a CSV with URL, username and password columns.",
  );
  const additions: Login[] = [],
    updates: Login[] = [],
    invalid: number[] = [],
    repeated: number[] = [],
    same: Login[] = [];
  const seen = new Set();
  const accounts = new Map(
    items.map((e) => [JSON.stringify([e.origin, e.username]), e]),
  );
  rows.forEach((row, i) => {
    try {
      const origin = site(row[url]),
        username = row[user],
        key = JSON.stringify([origin, username]);
      const old = accounts.get(key);
      const item = login({
        id: old?.id ?? crypto.randomUUID(),
        name: row[title] || old?.name || new URL(origin).hostname,
        origin,
        username,
        password: row[pass],
        note: row[note] || old?.note || "",
        favorite: old?.favorite ?? false,
      });
      if (seen.has(key)) {
        repeated.push(i + 2);
        return;
      }
      seen.add(key);
      if (!old) additions.push(item);
      else if (
        old.password === item.password &&
        old.name === item.name &&
        old.note === item.note
      )
        same.push(item);
      else updates.push(item);
    } catch {
      invalid.push(i + 2);
    }
  });
  return { additions, updates, invalid, repeated, same };
}
export function merge(items: Login[], plan: Plan, replace: boolean) {
  const updates = new Map(plan.updates.map((e) => [e.id, e]));
  return [
    ...items.map((e) => (replace ? (updates.get(e.id) ?? e) : e)),
    ...plan.additions,
  ];
}
