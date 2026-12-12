// Disposable OS key store for the integration binary only. The release never imports this file.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const root = process.env.KITPASS_TEST_KEYS;
if (!root || !process.env.KITPASS_URL?.startsWith("http://127.0.0.1:"))
  throw Error("Missing fixture");
Object.defineProperty(Bun, "secrets", {
  value: {
    async get({ name }: { name: string }) {
      return readFile(join(root!, name), "utf8").catch(() => null);
    },
    async set({ name, value }: { name: string; value: string }) {
      await writeFile(join(root!, name), value, { mode: 0o600 });
    },
  },
});
await import("../src/cli");
