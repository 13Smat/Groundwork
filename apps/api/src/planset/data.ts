import {
  createId,
  measuringBlockedReason,
  rescaleQuantity,
  summarizeQuantities,
  transitionPlansetScale,
  type PlansetPageKind,
  type PlansetScaleSource,
  type PlansetScaleState,
  type PlansetSheetStatus,
  type SheetQuantity,
} from "@groundwork/shared";
import type { Transaction } from "kysely";

import type { Database } from "../db/types.js";
import { ProblemError } from "../errors.js";

type Trx = Transaction<Database>;

export type SheetRow = {
  id: string;
  takeoff_id: string;
  file_id: string;
  page_index: number;
  name: string;
  width_pt: string;
  height_pt: string;
  rotation: number;
  user_unit: string;
  page_kind: PlansetPageKind;
  status: PlansetSheetStatus;
  scale_state: PlansetScaleState;
  scale_units_per_pt: string | null;
  scale_source: PlansetScaleSource | null;
  title_block_scale: string | null;
  title_block_scales: string[];
  mixed_scale: boolean;
  nts: boolean;
  scale_check_delta_pct: string | null;
  scale_checked_at: Date | null;
  thumbnail_key: string | null;
  error: string | null;
};

function notFound(detail: string): ProblemError {
  return new ProblemError({ status: 404, title: "Not Found", detail });
}

function conflict(detail: string): ProblemError {
  return new ProblemError({ status: 409, title: "Conflict", detail });
}

export async function requirePlansetTakeoff(trx: Trx, takeoffId: string) {
  const takeoff = await trx
    .selectFrom("takeoff")
    .select([
      "id",
      "kind",
      "status",
      "planset_file_id",
      "planset_status",
      "planset_error",
      "job_id",
    ])
    .where("id", "=", takeoffId)
    .executeTakeFirst();
  if (!takeoff) {
    throw notFound("That takeoff was not found.");
  }
  if (takeoff.kind !== "planset") {
    throw conflict("Plan sheets belong on a plan-set takeoff.");
  }
  return takeoff;
}

export async function getSheet(trx: Trx, sheetId: string): Promise<SheetRow> {
  const row = await trx
    .selectFrom("planset_sheet")
    .selectAll()
    .where("id", "=", sheetId)
    .executeTakeFirst();
  if (!row) {
    throw notFound("That sheet was not found.");
  }
  return asSheetRow(row);
}

function asSheetRow(row: {
  id: string;
  takeoff_id: string;
  file_id: string;
  page_index: number;
  name: string;
  width_pt: string;
  height_pt: string;
  rotation: number;
  user_unit: string;
  page_kind: string;
  status: string;
  scale_state: string;
  scale_units_per_pt: string | null;
  scale_source: string | null;
  title_block_scale: string | null;
  title_block_scales: string[];
  mixed_scale: boolean;
  nts: boolean;
  scale_check_delta_pct: string | null;
  scale_checked_at: Date | null;
  thumbnail_key: string | null;
  error: string | null;
}): SheetRow {
  return {
    ...row,
    page_kind: row.page_kind as PlansetPageKind,
    status: row.status as PlansetSheetStatus,
    scale_state: row.scale_state as PlansetScaleState,
    scale_source: row.scale_source as PlansetScaleSource | null,
  };
}

export async function listSheets(trx: Trx, takeoffId: string): Promise<SheetRow[]> {
  const rows = await trx
    .selectFrom("planset_sheet")
    .selectAll()
    .where("takeoff_id", "=", takeoffId)
    .orderBy("page_index")
    .execute();
  return rows.map(asSheetRow);
}

export async function insertPlanFile(
  trx: Trx,
  input: {
    workspaceId: string;
    memberId: string;
    fileId: string;
    storageKey: string;
    mime: string;
    bytes: number | null;
  },
): Promise<void> {
  await trx
    .insertInto("file")
    .values({
      id: input.fileId,
      workspace_id: input.workspaceId,
      storage_key: input.storageKey,
      mime: input.mime,
      bytes: input.bytes === null ? null : String(input.bytes),
      sha256: null,
      status: "pending",
      created_by: input.memberId,
    })
    .execute();
}

export async function markPlansetUploaded(
  trx: Trx,
  input: { takeoffId: string; fileId: string },
): Promise<void> {
  await trx
    .updateTable("takeoff")
    .set({
      planset_file_id: input.fileId,
      planset_status: "uploaded",
      planset_error: null,
    })
    .where("id", "=", input.takeoffId)
    .execute();
}

export async function writeSheetAudit(
  trx: Trx,
  input: {
    workspaceId: string;
    memberId: string;
    sheetId: string;
    action: string;
    diff: Record<string, unknown>;
  },
): Promise<void> {
  await trx
    .insertInto("audit_log")
    .values({
      workspace_id: input.workspaceId,
      actor_member_id: input.memberId,
      entity_type: "planset_sheet",
      entity_id: input.sheetId,
      action: input.action,
      diff: input.diff,
    })
    .execute();
}

export function presentSheet(row: SheetRow) {
  const blocked = measuringBlockedReason({
    status: row.status,
    scaleState: row.scale_state,
    nts: row.nts,
  });
  return {
    id: row.id,
    takeoff_id: row.takeoff_id,
    file_id: row.file_id,
    page_index: row.page_index,
    name: row.name,
    width_pt: row.width_pt,
    height_pt: row.height_pt,
    rotation: row.rotation,
    user_unit: row.user_unit,
    page_kind: row.page_kind,
    status: row.status,
    scale_state: row.scale_state,
    scale_units_per_pt: row.scale_units_per_pt,
    scale_source: row.scale_source,
    title_block_scale: row.title_block_scale,
    title_block_scales: row.title_block_scales,
    mixed_scale: row.mixed_scale,
    nts: row.nts,
    scale_check_delta_pct: row.scale_check_delta_pct,
    scale_checked_at: row.scale_checked_at ? row.scale_checked_at.toISOString() : null,
    check_failed: row.scale_check_delta_pct !== null && Number(row.scale_check_delta_pct) > 2,
    measuring_blocked: blocked !== null,
    measuring_blocked_reason: blocked,
    thumbnail_url: `/sheets/${row.id}/thumbnail`,
  };
}

/**
 * Before and after totals for a scale change. Part 2 stores sheet
 * measurements and passes those quantities in. ADR 0026 and ADR 0027.
 */
export function recalcSheetTotals(
  quantities: readonly SheetQuantity[],
  oldScale: number,
  newScale: number,
): {
  before: ReturnType<typeof summarizeQuantities>;
  after: ReturnType<typeof summarizeQuantities>;
} {
  return {
    before: summarizeQuantities(quantities),
    after: summarizeQuantities(quantities.map((row) => rescaleQuantity(row, oldScale, newScale))),
  };
}

export async function applyScale(
  trx: Trx,
  input: {
    sheet: SheetRow;
    scaleUnitsPerPt: string;
    source: PlansetScaleSource;
    nextState: PlansetScaleState;
    nts?: boolean;
    name?: string;
  },
): Promise<SheetRow> {
  const from = input.sheet.scale_state as PlansetScaleState;
  if (from !== input.nextState) {
    transitionPlansetScale(from, input.nextState);
  }
  await trx
    .updateTable("planset_sheet")
    .set({
      name: input.name ?? input.sheet.name,
      nts: input.nts ?? input.sheet.nts,
      scale_units_per_pt: input.scaleUnitsPerPt,
      scale_source: input.source,
      scale_state: input.nextState,
      scale_check_delta_pct: null,
      scale_checked_at: null,
    })
    .where("id", "=", input.sheet.id)
    .execute();
  return getSheet(trx, input.sheet.id);
}

export { createId, conflict, notFound };
