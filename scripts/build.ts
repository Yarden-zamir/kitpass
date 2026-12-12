import { mkdir, copyFile } from "node:fs/promises";
import { endpoint } from "../src/model";
const origin = endpoint(process.env.KITPASS_URL ?? "http://127.0.0.1:18787");
for (const target of ["web", "extension"]) {
  const outdir = (process.env.KITPASS_OUTPUT ?? "dist") + "/" + target;
  await mkdir(outdir, { recursive: true });
  const extension = target === "extension";
  const result = await Bun.build({
    entrypoints: extension ? ["src/app.tsx", "src/worker.ts"] : ["src/app.tsx"],
    outdir,
    minify: true,
    target: "browser",
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      KITPASS_ORIGIN: JSON.stringify(origin),
    },
  });
  if (!result.success) throw new AggregateError(result.logs);
  for (const file of [
    "index.html",
    "icon.png",
    "app.css",
    ...(extension ? [] : ["bridge.html"]),
  ]) {
    await copyFile("static/" + file, outdir + "/" + file);
  }
  if (extension)
    await Bun.write(
      outdir + "/manifest.json",
      JSON.stringify(
        {
          manifest_version: 3,
          name: "Kitpass",
          version: "0.1.0",
          description: "Save and fill logins from your encrypted Kitshn vault.",
          icons: { 128: "icon.png" },
          action: { default_popup: "index.html", default_title: "Kitpass" },
          background: { service_worker: "worker.js", type: "module" },
          permissions: [
            "activeTab",
            "scripting",
            "storage",
            "alarms",
            "clipboardWrite",
          ],
          host_permissions: [
            new URL(origin).protocol + "//" + new URL(origin).hostname + "/*",
          ],
          commands: {
            _execute_action: { suggested_key: { default: "Alt+Shift+K" } },
          },
        },
        null,
        2,
      ),
    );
}
