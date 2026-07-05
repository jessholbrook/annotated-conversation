import { defineConfig } from "vitest/config";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

// Mirror tsconfig's `@/*` → `./*` so tests can import modules that use the alias
// (e.g. the API route, which imports `@/lib/...`).
export default defineConfig({
  test: { environment: "node" },
  resolve: { alias: { "@": root } },
});
