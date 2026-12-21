/**
 * PlansetSheet processing. Spec 12: uploaded -> processing -> ready | failed.
 * A failed sheet stays failed. Measuring is allowed only when scale is confirmed
 * and the sheet is not marked NTS.
 */
export const PLANSET_SHEET_STATUSES = ["uploaded", "processing", "ready", "failed"] as const;

export type PlansetSheetStatus = (typeof PLANSET_SHEET_STATUSES)[number];

const PROCESS_NEXT: Record<PlansetSheetStatus, readonly PlansetSheetStatus[]> = {
  uploaded: ["processing"],
  processing: ["ready", "failed"],
  ready: [],
  failed: [],
};

export class IllegalPlansetSheetTransitionError extends Error {
  readonly from: PlansetSheetStatus;
  readonly to: PlansetSheetStatus;

  constructor(from: PlansetSheetStatus, to: PlansetSheetStatus) {
    super(`Cannot change a plan sheet from ${from} to ${to}.`);
    this.name = "IllegalPlansetSheetTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function isPlansetSheetStatus(value: string): value is PlansetSheetStatus {
  return (PLANSET_SHEET_STATUSES as readonly string[]).includes(value);
}

export function transitionPlansetSheet(
  from: PlansetSheetStatus,
  to: PlansetSheetStatus,
): PlansetSheetStatus {
  if (from === to || !PROCESS_NEXT[from].includes(to)) {
    throw new IllegalPlansetSheetTransitionError(from, to);
  }
  return to;
}

/** Spec 12: unset -> suggested -> confirmed. A later edit may return to suggested. */
export const PLANSET_SCALE_STATES = ["unset", "suggested", "confirmed"] as const;

export type PlansetScaleState = (typeof PLANSET_SCALE_STATES)[number];

const SCALE_NEXT: Record<PlansetScaleState, readonly PlansetScaleState[]> = {
  unset: ["suggested", "confirmed"],
  suggested: ["confirmed", "unset"],
  confirmed: ["suggested", "unset"],
};

export class IllegalPlansetScaleTransitionError extends Error {
  readonly from: PlansetScaleState;
  readonly to: PlansetScaleState;

  constructor(from: PlansetScaleState, to: PlansetScaleState) {
    super(`Cannot change a plan sheet scale from ${from} to ${to}.`);
    this.name = "IllegalPlansetScaleTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function isPlansetScaleState(value: string): value is PlansetScaleState {
  return (PLANSET_SCALE_STATES as readonly string[]).includes(value);
}

export function transitionPlansetScale(
  from: PlansetScaleState,
  to: PlansetScaleState,
): PlansetScaleState {
  if (from === to) {
    return to;
  }
  if (!SCALE_NEXT[from].includes(to)) {
    throw new IllegalPlansetScaleTransitionError(from, to);
  }
  return to;
}

export const PLANSET_SCALE_SOURCES = [
  "calibration",
  "preset",
  "text_suggestion",
  "copied",
] as const;

export type PlansetScaleSource = (typeof PLANSET_SCALE_SOURCES)[number];

export function isPlansetScaleSource(value: string): value is PlansetScaleSource {
  return (PLANSET_SCALE_SOURCES as readonly string[]).includes(value);
}

export const PLANSET_PAGE_KINDS = ["vector", "raster", "mixed"] as const;

export type PlansetPageKind = (typeof PLANSET_PAGE_KINDS)[number];
