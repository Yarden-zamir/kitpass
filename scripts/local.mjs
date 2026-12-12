// Use the real Kitshn Active Site router and SQLite adapter, with a persistent local data directory.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

const source = process.env.KITSHN_SOURCE;
if (!source?.startsWith("/")) {
  throw new Error(
    "Set KITSHN_SOURCE to the absolute path of a trusted Kitshn checkout.",
  );
}
// Initialize the core schema graph in the same order as the CLI.
await import(join(source, "packages/core/src/index.ts"));
const { startActiveTry } = await import(
  join(source, "packages/kitshn/src/v3/active-try.ts")
);
process.umask(0o077);
const root = new URL("../dist/web/", import.meta.url);
const files = {
  "/": "text/html",
  "/app.js": "text/javascript",
  "/app.css": "text/css",
  "/bridge.html": "text/html",
  "/icon.png": "image/png",
  "/fonts/BricolageGrotesque.ttf": "font/ttf",
  "/fonts/JetBrainsMono.ttf": "font/ttf",
};
const assets = createServer(async (req, res) => {
  try {
    const path = req.url;
    if (!Object.hasOwn(files, path)) return res.writeHead(404).end();
    const data = await readFile(
      new URL(path === "/" ? "index.html" : path.slice(1), root),
    );
    res
      .writeHead(200, {
        "content-type": files[path],
        "cache-control": "no-store",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
      })
      .end(data);
  } catch {
    res.writeHead(500).end();
  }
});
assets.listen(0, "127.0.0.1");
await once(assets, "listening");
const app = await startActiveTry({
  config: { kv: true },
  cardId: "kitpass",
  identity: process.env.KITSHN_TRY_AS ?? "use",
  dataDir: process.env.KITPASS_DATA ?? join(homedir(), ".kitpass"),
  secrets: {},
  port: Number(process.env.PORT ?? 18787),
  upstream: "http://127.0.0.1:" + assets.address().port,
  log: console.error,
});
console.log("Kitpass local preview • http://127.0.0.1:" + app.port);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    assets.close();
    await app.close();
  });
