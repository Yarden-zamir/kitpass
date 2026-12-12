// Optional, read-only Chrome native messaging. No HTTP listener and no generic op forwarding.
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

const host = "com.kitshn.kitpass";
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
export function install(id: string) {
  check(
    /^[a-p]{32}$/.test(id) && !!Bun.main.startsWith("/$bunfs/"),
    "Use the compiled CLI and the installed Kitpass extension ID.",
  );
  const dir = folder();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(dir, host + ".json"),
    JSON.stringify({
      name: host,
      description: "Kitpass shared logins",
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
export function chromeHost(origin: string) {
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
  function answer() {
    try {
      const count = read(4).readUInt32LE();
      check(count > 0 && count <= 4096, "Invalid Chrome request.");
      const input = JSON.parse(read(count).toString());
      if (input.action === "list") {
        const { entries, name, wires } = directory();
        return {
          name,
          entries: entries.map(({ key, label, state }) => ({
            key,
            label,
            state,
            conditions: wires
              .filter((w) => w.key === key)
              .map((w) => w.description),
          })),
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
  const payload = Buffer.from(JSON.stringify(answer()));
  check(payload.length <= 1024 * 1024, "Too many shared logins.");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  const frame = Buffer.concat([header, payload]);
  for (let offset = 0; offset < frame.length;)
    offset += writeSync(1, frame, offset, frame.length - offset);
}
