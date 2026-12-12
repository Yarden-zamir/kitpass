import { defineApp, site } from "kitshn";

export default defineApp(
  site({
    output: "dist/web",
    kv: true,
    hostname: true,
    build: "npm ci --ignore-scripts && bun --no-env-file scripts/build.ts --web",
  }),
);
