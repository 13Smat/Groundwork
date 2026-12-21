import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("plan PDF stays local", () => {
  it("does not load pdf.js worker, fonts, or cmaps from a CDN", () => {
    const files = [
      "apps/web/src/takeoff/pdfjs-local.ts",
      "apps/web/src/takeoff/planset-page.tsx",
      "apps/web/src/proposal/preview.tsx",
      "apps/web/vite.config.ts",
      "apps/api/src/planset/pdfjs.ts",
    ];
    for (const file of files) {
      const text = readFileSync(path.join(root, file), "utf8");
      expect(text).not.toMatch(/cdnjs|unpkg|jsdelivr|mozilla\.github\.io\/pdf\.js/i);
    }
    const local = readFileSync(path.join(root, "apps/web/src/takeoff/pdfjs-local.ts"), "utf8");
    expect(local).toContain("/pdfjs/cmaps/");
    expect(local).toContain("pdf.worker.min.mjs?url");
  });
});
