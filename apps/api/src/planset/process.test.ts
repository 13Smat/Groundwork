import { describe, expect, it } from "vitest";

import {
  calibrationSheetPdf,
  detectorFixturePdf,
  mixedScalePdf,
  passwordProtectedPdf,
  rotatedSheetPdf,
} from "./pdf-fixture.js";
import { classifyPage } from "./detect.js";
import { PASSWORD_DETAIL } from "./pdfjs.js";
import { readPlanPages } from "./process.js";

describe("plan-set PDF processing", () => {
  it("classifies 10 vector and 10 raster fixture pages", async () => {
    const pages = await readPlanPages(detectorFixturePdf());
    expect(pages).toHaveLength(20);
    expect(pages.slice(0, 10).every((page) => page.pageKind === "vector")).toBe(true);
    expect(pages.slice(10).every((page) => page.pageKind === "raster")).toBe(true);
  });

  it("reads the calibration sheet title block and names the sheet", async () => {
    const pages = await readPlanPages(calibrationSheetPdf());
    expect(pages[0]?.name).toBe("Sheet C-101");
    expect(pages[0]?.titleBlockScale).toBe(`1"=20'`);
    expect(pages[0]?.pageKind).toBe("vector");
    expect(pages[0]?.thumbnailPng.byteLength).toBeGreaterThan(20);
  });

  it("flags mixed scales and NTS from the text layer", async () => {
    const pages = await readPlanPages(mixedScalePdf());
    expect(pages[0]?.mixedScale).toBe(true);
    expect(pages[1]?.nts).toBe(true);
  });

  it("rejects a password-protected PDF", async () => {
    await expect(readPlanPages(passwordProtectedPdf())).rejects.toMatchObject({
      problemBody: { detail: PASSWORD_DETAIL },
    });
  });

  it("treats mixed operator lists as mixed", () => {
    expect(classifyPage([85, 91, 91, 91])).toBe("mixed");
  });

  it("normalizes a rotated page with a non-square user unit", async () => {
    const pages = await readPlanPages(rotatedSheetPdf());
    expect(pages[0]?.rotation).toBe(90);
    expect(pages[0]?.userUnit).toBe(2);
    expect(pages[0]?.widthPt).toBeGreaterThan(0);
    expect(pages[0]?.heightPt).toBeGreaterThan(0);
    expect(pages[0]?.name).toBe("Sheet R-1");
  });
});
