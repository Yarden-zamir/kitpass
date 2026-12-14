import { version } from "../package.json";
import { mkdir, copyFile, readdir, lstat } from "node:fs/promises";
import { endpoint } from "../src/model";
import themes from "../themes.json";
const icons = {
  16: "icon-16.png",
  32: "icon-32.png",
  48: "icon-48.png",
  128: "icon.png",
};
const colors = Object.entries(themes)
  .map(([id, theme]) => {
    const root = id === "ink" ? ":root" : ':root[data-theme="' + id + '"]';
    const rules = (mode: "light" | "dark") =>
      "color-scheme:" +
      mode +
      ";" +
      Object.entries(theme[mode])
        .map(([name, color]) => "--" + name + ":" + color + ";")
        .join("");
    const light = rules("light"),
      dark = rules("dark");
    return `${root}{${light}}
${root}[data-mode="dark"]{${dark}}
@media(prefers-color-scheme:dark){${root}:not([data-mode="light"]){${dark}}}`;
  })
  .join("\n");
const css = colors + "\n" + (await Bun.file("static/app.css").text());
const origin = endpoint(process.env.KITPASS_URL ?? "http://127.0.0.1:18787");
if (
  process.env.KITPASS_PASSKEY !== undefined &&
  !["0", "1"].includes(process.env.KITPASS_PASSKEY)
)
  throw Error("KITPASS_PASSKEY must be 0 or 1.");
const webOnly = process.argv.includes("--web");
if (!webOnly && process.env.KITPASS_CARD && !process.env.KITPASS_URL)
  throw Error("Set KITPASS_URL to the card's website to build the extension.");
for (const target of webOnly ? ["web"] : ["web", "extension"]) {
  const outdir = (process.env.KITPASS_OUTPUT ?? "dist") + "/" + target;
  await mkdir(outdir, { recursive: true });
  const extension = target === "extension";
  const native = extension && !process.env.KITPASS_URL;
  const files = [
    "index.html",
    ...Object.values(icons),
    ...(extension ? [] : ["bridge.html"]),
    ...["JetBrainsMono", "BricolageGrotesque"].flatMap((font) => [
      "fonts/" + font + ".ttf",
      "fonts/" + font + "-OFL.txt",
    ]),
  ];
  const allowed = new Set([
    ...files,
    "fonts",
    "app.css",
    "app.js",
    ...(extension ? ["worker.js", "manifest.json"] : []),
  ]);
  if (!(await lstat(outdir)).isDirectory())
    throw Error("Expected a build directory.");
  for (const path of await readdir(outdir, { recursive: true })) {
    const stat = await lstat(outdir + "/" + path);
    if (
      !allowed.has(path) ||
      !(path === "fonts" ? stat.isDirectory() : stat.isFile()) ||
      (!stat.isDirectory() && stat.nlink !== 1)
    )
      throw Error(
        "Unexpected files in build output. Choose a clean directory.",
      );
  }
  const result = await Bun.build({
    entrypoints: extension ? ["src/app.tsx", "src/worker.ts"] : ["src/app.tsx"],
    outdir,
    minify: true,
    target: "browser",
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      KITPASS_ORIGIN: JSON.stringify(extension ? origin : ""),
      KITPASS_STRONG: JSON.stringify(process.env.KITPASS_PASSKEY === "1"),
      KITPASS_NATIVE_VAULT: JSON.stringify(native),
      KITPASS_CARD_MODE: JSON.stringify(!!process.env.KITPASS_CARD),
    },
  });
  if (!result.success) throw new AggregateError(result.logs);
  await mkdir(outdir + "/fonts", { recursive: true });
  for (const file of files) {
    await copyFile("static/" + file, outdir + "/" + file);
  }
  await Bun.write(outdir + "/app.css", css);

  if (extension)
    await Bun.write(
      outdir + "/manifest.json",
      JSON.stringify(
        {
          manifest_version: 3,
          name: "Kitpass",
          version,
          description: native
            ? "Find Kitshn logins, secrets and values. Fill a matching login or the ordinary fields you choose."
            : "Save and fill logins from your encrypted Kitshn vault.",
          icons,
          action: {
            default_icon: icons,
            default_popup: "index.html",
            default_title: "Kitpass",
          },
          background: { service_worker: "worker.js", type: "module" },
          permissions: [
            "activeTab",
            "scripting",
            "storage",
            "alarms",
            "idle",
            "nativeMessaging",
            "clipboardWrite",
          ],
          host_permissions: native
            ? []
            : [
                new URL(origin).protocol +
                  "//" +
                  new URL(origin).hostname +
                  "/*",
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
