import {
  ROW_NEEDS_REVIEW,
  createId,
  extractScheduleTables,
  hasPermission,
  matchScheduleNames,
  type ScheduleExtraction,
  type ScheduleRow,
  type TextGlyph,
} from "@groundwork/shared";
import { sql, type Transaction } from "kysely";

import type { Database } from "../db/types.js";
import { ProblemError } from "../errors.js";

type Trx = Transaction<Database>;

const READ_ONLY = "A final takeoff is read-only. Reopen it to draft a new version.";

export type ScheduleSheetView = {
  sheet_id: string;
  page_index: number;
  outcome: "extracted" | "no_text_layer" | "no_table" | "needs_review";
  message: string | null;
  rows: ScheduleDraftView[];
};

export type ScheduleDraftView = {
  id: string;
  sheet_id: string;
  row_index: number;
  status: "draft" | "accepted" | "dismissed";
  ambiguous: boolean;
  review_reason: string | null;
  quantity: string | null;
  symbol: string | null;
  botanical_name: string | null;
  common_name: string | null;
  size_label: string | null;
  proposed_name: string | null;
  matched_takeoff_item_id: string | null;
  matched_catalog_item_id: string | null;
  match_confidence: number | null;
  bbox: { x: number; y: number; width: number; height: number };
  accepted_measurement_id: string | null;
};

export type AcceptedSchedule = {
  id: string;
  status: "accepted";
  takeoff_item_id: string;
  measurement_id: string;
  created_item: boolean;
  quantity: string;
};

type StoredSheet = {
  id: string;
  pageIndex: number;
  glyphs: TextGlyph[] | null;
};

function notFound(detail: string): ProblemError {
  return new ProblemError({ status: 404, title: "Not Found", detail });
}

function conflict(detail: string): ProblemError {
  return new ProblemError({ status: 409, title: "Conflict", detail });
}

function badRequest(detail: string): ProblemError {
  return new ProblemError({ status: 400, title: "Bad Request", detail });
}

function forbidden(): ProblemError {
  return new ProblemError({
    status: 403,
    title: "Forbidden",
    detail: "You do not have permission to add a takeoff item.",
  });
}

function asOutcome(value: string): ScheduleSheetView["outcome"] {
  if (
    value === "extracted" ||
    value === "no_text_layer" ||
    value === "no_table" ||
    value === "needs_review"
  ) {
    return value;
  }
  return "needs_review";
}

function asStatus(value: string): ScheduleDraftView["status"] {
  if (value === "accepted" || value === "dismissed") {
    return value;
  }
  return "draft";
}

function decimal(value: string | number | null): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function listScheduleSheets(
  trx: Trx,
  takeoffId: string,
): Promise<ScheduleSheetView[]> {
  const extractions = await trx
    .selectFrom("schedule_extraction")
    .innerJoin("planset_sheet", "planset_sheet.id", "schedule_extraction.sheet_id")
    .select([
      "schedule_extraction.sheet_id as sheet_id",
      "schedule_extraction.outcome as outcome",
      "schedule_extraction.message as message",
      "planset_sheet.page_index as page_index",
    ])
    .where("schedule_extraction.takeoff_id", "=", takeoffId)
    .orderBy("planset_sheet.page_index")
    .execute();
  const drafts = await trx
    .selectFrom("schedule_draft")
    .selectAll()
    .where("takeoff_id", "=", takeoffId)
    .where("status", "!=", "dismissed")
    .orderBy("row_index")
    .orderBy("id")
    .execute();
  return extractions.map((sheet) => ({
    sheet_id: sheet.sheet_id,
    page_index: sheet.page_index,
    outcome: asOutcome(sheet.outcome),
    message: sheet.message,
    rows: drafts.filter((row) => row.sheet_id === sheet.sheet_id).map(presentDraft),
  }));
}

export async function replaceScheduleDrafts(
  trx: Trx,
  input: {
    workspaceId: string;
    takeoffId: string;
    actorId: string;
    sheets: readonly StoredSheet[];
  },
): Promise<void> {
  if (input.sheets.length === 0) {
    return;
  }
  const takeoff = await trx
    .selectFrom("takeoff")
    .select(["status"])
    .where("id", "=", input.takeoffId)
    .executeTakeFirst();
  if (!takeoff) {
    throw notFound("That takeoff was not found.");
  }
  if (takeoff.status === "final") {
    throw conflict(READ_ONLY);
  }
  const takeoffItems = await trx
    .selectFrom("takeoff_item")
    .select(["id", "name", "measure_kind", "archived_at"])
    .execute();
  const catalogItems = await trx
    .selectFrom("catalog_item")
    .select(["id", "name", "archived_at"])
    .execute();
  const sheetIds = input.sheets.map((sheet) => sheet.id);
  await trx
    .deleteFrom("schedule_draft")
    .where("sheet_id", "in", sheetIds)
    .where("status", "=", "draft")
    .execute();

  for (const sheet of input.sheets) {
    const extracted =
      sheet.glyphs === null
        ? {
            outcome: "needs_review" as const,
            message: "That page is not in the plan PDF.",
            rows: [] as ScheduleRow[],
          }
        : extractScheduleTables(sheet.glyphs);
    const settled = await trx
      .selectFrom("schedule_draft")
      .select(["bbox_x", "bbox_y", "bbox_width", "bbox_height"])
      .where("sheet_id", "=", sheet.id)
      .where("status", "in", ["accepted", "dismissed"])
      .execute();
    const kept: { ambiguous: boolean }[] = [];
    for (const row of extracted.rows) {
      if (matchesSettledRow(settled, row)) {
        continue;
      }
      const labels = [row.commonName, row.botanicalName, row.proposedName].filter(
        (label): label is string => label !== null && label !== "",
      );
      const match = matchScheduleNames(
        labels,
        takeoffItems.map((item) => ({
          id: item.id,
          name: item.name,
          measureKind: item.measure_kind,
          archived: item.archived_at !== null,
        })),
        catalogItems.map((item) => ({
          id: item.id,
          name: item.name,
          archived: item.archived_at !== null,
        })),
      );
      const ambiguous = row.ambiguous || match.ambiguous;
      const reviewReason = row.reviewReason ?? match.reviewReason;
      kept.push({ ambiguous });
      await trx
        .insertInto("schedule_draft")
        .values({
          id: createId(),
          workspace_id: input.workspaceId,
          takeoff_id: input.takeoffId,
          sheet_id: sheet.id,
          row_index: row.rowIndex,
          status: "draft",
          ambiguous,
          review_reason: reviewReason,
          quantity: row.quantity === null ? null : row.quantity.toFixed(4),
          symbol: clip(row.symbol, 80),
          botanical_name: clip(row.botanicalName, 200),
          common_name: clip(row.commonName, 200),
          size_label: clip(row.sizeLabel, 80),
          proposed_name: clip(row.proposedName, 200),
          matched_takeoff_item_id: match.takeoffItemId,
          matched_catalog_item_id: match.catalogItemId,
          match_confidence: match.confidence === null ? null : match.confidence.toFixed(3),
          bbox_x: row.bbox.x.toFixed(4),
          bbox_y: row.bbox.y.toFixed(4),
          bbox_width: row.bbox.width.toFixed(4),
          bbox_height: row.bbox.height.toFixed(4),
          accepted_measurement_id: null,
          created_by: input.actorId,
        })
        .execute();
    }
    const outcome = extractionOutcome(extracted, kept);
    await trx
      .insertInto("schedule_extraction")
      .values({
        id: createId(),
        workspace_id: input.workspaceId,
        takeoff_id: input.takeoffId,
        sheet_id: sheet.id,
        outcome: outcome.outcome,
        message: outcome.message,
        created_by: input.actorId,
      })
      .onConflict((conflictTarget) =>
        conflictTarget.columns(["takeoff_id", "sheet_id"]).doUpdateSet({
          outcome: outcome.outcome,
          message: outcome.message,
        }),
      )
      .execute();
  }
}

export async function acceptScheduleDraft(
  trx: Trx,
  input: {
    draftId: string;
    workspaceId: string;
    memberId: string;
    permissions: readonly string[];
    quantity?: string;
    proposedName?: string;
    takeoffItemId?: string | null;
  },
): Promise<AcceptedSchedule> {
  const draft = await trx
    .selectFrom("schedule_draft")
    .selectAll()
    .where("id", "=", input.draftId)
    .forUpdate()
    .executeTakeFirst();
  if (!draft) {
    throw notFound("That schedule row was not found.");
  }
  const takeoff = await trx
    .selectFrom("takeoff")
    .select(["id", "status", "kind"])
    .where("id", "=", draft.takeoff_id)
    .executeTakeFirst();
  if (!takeoff || takeoff.kind !== "planset") {
    throw notFound("That takeoff was not found.");
  }
  if (takeoff.status === "final") {
    throw conflict(READ_ONLY);
  }
  if (draft.status === "accepted") {
    throw conflict("That schedule row was already accepted.");
  }
  if (draft.status === "dismissed") {
    throw conflict("That schedule row was dismissed.");
  }
  const quantityText = input.quantity ?? draft.quantity ?? "";
  const count = wholeCount(quantityText);
  if (count === null) {
    throw badRequest("Enter a whole count before accepting this row.");
  }
  const typedName = (
    input.proposedName ??
    draft.proposed_name ??
    draft.common_name ??
    draft.botanical_name ??
    ""
  ).trim();
  let itemId =
    input.takeoffItemId === undefined ? draft.matched_takeoff_item_id : input.takeoffItemId;
  let created = false;
  let label = typedName;
  if (itemId) {
    const item = await trx
      .selectFrom("takeoff_item")
      .select(["id", "name", "measure_kind", "archived_at"])
      .where("id", "=", itemId)
      .executeTakeFirst();
    if (!item || item.archived_at) {
      if (input.takeoffItemId) {
        throw notFound("That takeoff item was not found.");
      }
      itemId = null;
    } else if (item.measure_kind !== "count") {
      throw conflict("That takeoff item is not a count.");
    } else {
      label = typedName || item.name;
    }
  }
  if (!itemId) {
    if (typedName === "") {
      throw badRequest("Enter a name before accepting this row.");
    }
    if (typedName.length > 200) {
      throw badRequest("The item name must be 200 characters or fewer.");
    }
    if (!hasPermission(input.permissions, "catalog.manage")) {
      throw forbidden();
    }
    itemId = createId();
    await trx
      .insertInto("takeoff_item")
      .values({
        id: itemId,
        workspace_id: input.workspaceId,
        name: typedName,
        measure_kind: "count",
        default_unit: "ea",
        category: null,
        color: null,
        archived_at: null,
        created_by: input.memberId,
      })
      .execute();
    created = true;
    label = typedName;
  }
  const claimed = await trx
    .updateTable("schedule_draft")
    .set({
      status: "accepted",
      quantity: count.toFixed(4),
      proposed_name: typedName || draft.proposed_name,
      matched_takeoff_item_id: itemId,
    })
    .where("id", "=", draft.id)
    .where("status", "=", "draft")
    .executeTakeFirst();
  if (Number(claimed.numUpdatedRows) === 0) {
    throw conflict("That schedule row was already accepted.");
  }
  const measurementId = createId();
  try {
    await sql`
      insert into measurement (
        id, workspace_id, takeoff_id, takeoff_item_id, kind,
        geom, sheet_id, sheet_geom, value_m2, value_m, count,
        source, label, created_by
      ) values (
        ${measurementId}::uuid,
        ${input.workspaceId}::uuid,
        ${draft.takeoff_id}::uuid,
        ${itemId}::uuid,
        'count',
        null,
        null,
        null,
        null,
        null,
        ${count},
        'manual',
        ${label.slice(0, 200)},
        ${input.memberId}
      )
    `.execute(trx);
  } catch (error) {
    rethrowSchedule(error);
  }
  await trx
    .updateTable("schedule_draft")
    .set({ accepted_measurement_id: measurementId })
    .where("id", "=", draft.id)
    .where("status", "=", "accepted")
    .execute();
  await trx
    .insertInto("audit_log")
    .values({
      workspace_id: input.workspaceId,
      actor_member_id: input.memberId,
      entity_type: "schedule_draft",
      entity_id: draft.id,
      action: "accept",
      diff: {
        measurement_id: measurementId,
        takeoff_item_id: itemId,
        quantity: count,
        created_item: created,
      },
    })
    .execute();
  return {
    id: draft.id,
    status: "accepted",
    takeoff_item_id: itemId,
    measurement_id: measurementId,
    created_item: created,
    quantity: count.toFixed(4),
  };
}

export async function dismissScheduleDraft(
  trx: Trx,
  input: { draftId: string; workspaceId: string; memberId: string },
): Promise<{ id: string; status: "dismissed" }> {
  const draft = await trx
    .selectFrom("schedule_draft")
    .select(["id", "takeoff_id", "status"])
    .where("id", "=", input.draftId)
    .forUpdate()
    .executeTakeFirst();
  if (!draft) {
    throw notFound("That schedule row was not found.");
  }
  const takeoff = await trx
    .selectFrom("takeoff")
    .select(["status"])
    .where("id", "=", draft.takeoff_id)
    .executeTakeFirst();
  if (!takeoff) {
    throw notFound("That takeoff was not found.");
  }
  if (takeoff.status === "final") {
    throw conflict(READ_ONLY);
  }
  if (draft.status === "accepted") {
    throw conflict("That schedule row was already accepted.");
  }
  if (draft.status !== "dismissed") {
    const dismissed = await trx
      .updateTable("schedule_draft")
      .set({ status: "dismissed" })
      .where("id", "=", draft.id)
      .where("status", "=", "draft")
      .executeTakeFirst();
    if (Number(dismissed.numUpdatedRows) === 0) {
      throw conflict("That schedule row was already accepted.");
    }
    await trx
      .insertInto("audit_log")
      .values({
        workspace_id: input.workspaceId,
        actor_member_id: input.memberId,
        entity_type: "schedule_draft",
        entity_id: draft.id,
        action: "dismiss",
        diff: {},
      })
      .execute();
  }
  return { id: draft.id, status: "dismissed" };
}

function extractionOutcome(
  extracted: ScheduleExtraction,
  kept: readonly { ambiguous: boolean }[],
): { outcome: ScheduleSheetView["outcome"]; message: string | null } {
  if (
    extracted.outcome === "needs_review" ||
    extracted.outcome === "no_text_layer" ||
    extracted.outcome === "no_table"
  ) {
    return { outcome: extracted.outcome, message: extracted.message };
  }
  if (kept.some((row) => row.ambiguous)) {
    return { outcome: "needs_review", message: ROW_NEEDS_REVIEW };
  }
  if (kept.length === 0) {
    return { outcome: "no_table", message: extracted.message };
  }
  return { outcome: "extracted", message: null };
}

function matchesSettledRow(
  settled: readonly {
    bbox_x: string;
    bbox_y: string;
    bbox_width: string;
    bbox_height: string;
  }[],
  row: ScheduleRow,
): boolean {
  return settled.some(
    (item) =>
      Math.abs(Number(item.bbox_x) - row.bbox.x) <= 1 &&
      Math.abs(Number(item.bbox_y) - row.bbox.y) <= 1 &&
      Math.abs(Number(item.bbox_width) - row.bbox.width) <= 1 &&
      Math.abs(Number(item.bbox_height) - row.bbox.height) <= 1,
  );
}

function presentDraft(row: {
  id: string;
  sheet_id: string;
  row_index: number;
  status: string;
  ambiguous: boolean;
  review_reason: string | null;
  quantity: string | null;
  symbol: string | null;
  botanical_name: string | null;
  common_name: string | null;
  size_label: string | null;
  proposed_name: string | null;
  matched_takeoff_item_id: string | null;
  matched_catalog_item_id: string | null;
  match_confidence: string | null;
  bbox_x: string;
  bbox_y: string;
  bbox_width: string;
  bbox_height: string;
  accepted_measurement_id: string | null;
}): ScheduleDraftView {
  return {
    id: row.id,
    sheet_id: row.sheet_id,
    row_index: row.row_index,
    status: asStatus(row.status),
    ambiguous: row.ambiguous,
    review_reason: row.review_reason,
    quantity: row.quantity,
    symbol: row.symbol,
    botanical_name: row.botanical_name,
    common_name: row.common_name,
    size_label: row.size_label,
    proposed_name: row.proposed_name,
    matched_takeoff_item_id: row.matched_takeoff_item_id,
    matched_catalog_item_id: row.matched_catalog_item_id,
    match_confidence: row.match_confidence === null ? null : Number(row.match_confidence),
    bbox: {
      x: decimal(row.bbox_x),
      y: decimal(row.bbox_y),
      width: decimal(row.bbox_width),
      height: decimal(row.bbox_height),
    },
    accepted_measurement_id: row.accepted_measurement_id,
  };
}

function wholeCount(quantity: string): number | null {
  const value = Number(quantity);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  const rounded = Math.round(value);
  if (Math.abs(value - rounded) > 1e-6 || rounded < 1 || rounded > 2_147_483_647) {
    return null;
  }
  return rounded;
}

function clip(value: string | null, max: number): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "") {
    return null;
  }
  return trimmed.slice(0, max);
}

function rethrowSchedule(error: unknown): never {
  const text = error instanceof Error ? error.message : "";
  if (text.includes("final takeoff") || text.includes("read-only")) {
    throw conflict(READ_ONLY);
  }
  throw error instanceof Error ? error : new Error("Could not store the schedule count.");
}
