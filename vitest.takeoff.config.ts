import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "apps/api/test/takeoff.integration.test.ts",
      "apps/api/test/assist-review.integration.test.ts",
      "apps/api/test/planset.integration.test.ts",
    ],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
