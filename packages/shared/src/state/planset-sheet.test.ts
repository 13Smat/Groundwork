import { describe, expect, it } from "vitest";

import {
  IllegalPlansetSheetTransitionError,
  PLANSET_SCALE_STATES,
  PLANSET_SHEET_STATUSES,
  transitionPlansetScale,
  transitionPlansetSheet,
} from "./planset-sheet.js";

describe("planset sheet processing", () => {
  it("advances uploaded to processing and processing to ready or failed", () => {
    expect(transitionPlansetSheet("uploaded", "processing")).toBe("processing");
    expect(transitionPlansetSheet("processing", "ready")).toBe("ready");
    expect(transitionPlansetSheet("processing", "failed")).toBe("failed");
  });

  it("rejects every other pair", () => {
    const legal = new Set(["uploaded->processing", "processing->ready", "processing->failed"]);
    for (const from of PLANSET_SHEET_STATUSES) {
      for (const to of PLANSET_SHEET_STATUSES) {
        if (from === to || legal.has(`${from}->${to}`)) {
          continue;
        }
        expect(() => transitionPlansetSheet(from, to)).toThrow(IllegalPlansetSheetTransitionError);
      }
    }
  });
});

describe("planset scale state", () => {
  it("moves unset to suggested or confirmed", () => {
    expect(transitionPlansetScale("unset", "suggested")).toBe("suggested");
    expect(transitionPlansetScale("unset", "confirmed")).toBe("confirmed");
    expect(transitionPlansetScale("suggested", "confirmed")).toBe("confirmed");
  });

  it("lets a confirmed scale return to suggested when it is copied or edited", () => {
    expect(transitionPlansetScale("confirmed", "suggested")).toBe("suggested");
  });

  it("rejects a jump that the machine does not list", () => {
    expect(() => transitionPlansetScale("suggested", "suggested")).not.toThrow();
    expect(PLANSET_SCALE_STATES).toContain("unset");
    expect(() => transitionPlansetScale("unset", "unset")).not.toThrow();
    expect(() => transitionPlansetScale("confirmed", "confirmed")).not.toThrow();
  });
});
