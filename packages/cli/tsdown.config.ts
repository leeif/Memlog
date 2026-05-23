import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    entry: "src/entry.ts",
    daemon: "src/commands/daemon.ts",
    "daemon-child": "src/commands/daemon-child.ts",
  },
  outDir: "dist",
  format: ["esm"],
  platform: "node",
  target: "node20",
  clean: true,
  sourcemap: true,
  dts: false,
  shims: false,
  treeshake: true,
  external: [
    "better-sqlite3",
    "fastify",
    "zod",
  ],
  noExternal: [/^@memoryforhuman\//],
});
