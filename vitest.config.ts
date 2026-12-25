import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path.join(root, "src"),
      "server-only": path.join(root, "src/test/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/e2e/**"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Most of a run waits on in-memory databases, one per file. Two workers cut
    // the wall time by about 40% for the same CPU; each extra worker adds about
    // 0.6 GB of memory and little speed.
    maxWorkers: 2,
  },
});
