import { defineApp, site } from "kitshn";

export default defineApp(
  site({
    output: "dist/web",
    kv: true,
    hostname: true,
    build: "npm ci && bun scripts/build.ts",
  }),
);
