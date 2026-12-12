import { promote } from "./package-check.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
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
