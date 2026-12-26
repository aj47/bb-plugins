import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["*.test.ts"], environment: "node", globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"] },
});
