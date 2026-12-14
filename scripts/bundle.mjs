import { promote } from "./package-check.mjs";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  copyFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import pkg from "../package.json" with { type: "json" };
if (process.platform === "darwin") {
  const stage = mkdtempSync("dist/.bundle-");
  const app = stage + "/Kitpass.app",
    contents = app + "/Contents",
    icons = stage + "/Kitpass.iconset";
  for (const dir of [icons, contents + "/Resources", contents + "/MacOS"])
    mkdirSync(dir, { recursive: true });
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2]) {
      const pixels = String(scale * size);
      const dest =
        icons +
        "/icon_" +
        size +
        "x" +
        size +
        (scale === 2 ? "@2x" : "") +
        ".png";
      execFileSync("sips", [
        "-z",
        pixels,
        pixels,
        "desktop/assets/Kitpass.png",
        "--out",
        dest,
      ]);
    }
  execFileSync("iconutil", [
    "-c",
    "icns",
    icons,
    "-o",
    contents + "/Resources/Kitpass.icns",
  ]);
  for (const [src, dest] of [
    ["desktop/assets/Info.plist", "Info.plist"],
    ["dist/kitpass-desktop", "MacOS/Kitpass"],
    ["dist/kitpass", "MacOS/kitpass-cli"],
  ])
    copyFileSync(src, contents + "/" + dest);
  // Use the signed resources as a reference for the standard unpacked folder.
  const manifest = JSON.parse(
    readFileSync("dist/extension/manifest.json", "utf8"),
  );
  if (
    manifest.name === "Kitpass" &&
    manifest.version === pkg.version &&
    manifest.manifest_version === 3 &&
    manifest.background?.service_worker === "worker.js" &&
    !("key" in manifest) &&
    manifest.host_permissions?.length === 0
  ) {
    cpSync("dist/extension", contents + "/Resources/Chrome", {
      recursive: true,
    });
  }
  execFileSync("codesign", [
    "--force",
    "--sign",
    "-",
    "--preserve-metadata=entitlements",
    contents + "/MacOS/kitpass-cli",
  ]);
  execFileSync("codesign", ["--force", "--sign", "-", app]);
  promote(app, "dist/Kitpass.app");
  rmSync(stage, { recursive: true, force: true });
}
