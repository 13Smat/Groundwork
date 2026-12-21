import "./canvas-env.js";

import { createCanvas } from "@napi-rs/canvas";
import {
  createId,
  parseScaleText,
  sheetNameFromText,
  type PlansetPageKind,
  type TextGlyph,
} from "@groundwork/shared";
import type { Kysely } from "kysely";

import type { Database } from "../db/types.js";
import { withWorkspaceContext } from "../db/workspace.js";
import { ProblemError } from "../errors.js";
import { getObject, putObject } from "../storage/s3.js";
import { classifyPage } from "./detect.js";
import { glyphsFromTextItems } from "./glyphs.js";
import { replaceScheduleDrafts } from "./schedule.js";
import {
  ensurePdfWorker,
  getDocument,
  isPasswordError,
  nodeDocumentParams,
  PASSWORD_DETAIL,
} from "./pdfjs.js";

export type PlansetProcessMessage = {
  workspaceId: string;
  takeoffId: string;
  fileId: string;
  actorMemberId: string;
};

export type ProcessedPage = {
  pageIndex: number;
  name: string;
  widthPt: number;
  heightPt: number;
  rotation: number;
  userUnit: number;
  pageKind: PlansetPageKind;
  text: string;
  glyphs: TextGlyph[];
  titleBlockScale: string | null;
  titleBlockScales: string[];
  mixedScale: boolean;
  nts: boolean;
  suggestedUnitsPerPt: number | null;
  thumbnailPng: Buffer;
};

const THUMB_WIDTH = 160;

function normalizeRotation(value: number): 0 | 90 | 180 | 270 {
  const rotate = ((Math.round(value) % 360) + 360) % 360;
  if (rotate === 90 || rotate === 180 || rotate === 270) {
    return rotate;
  }
  return 0;
}

export async function readPlanPages(bytes: Buffer): Promise<ProcessedPage[]> {
  ensurePdfWorker();
  let doc;
  try {
    doc = await getDocument(nodeDocumentParams(new Uint8Array(bytes))).promise;
  } catch (error) {
    if (isPasswordError(error)) {
      throw new ProblemError({ status: 400, title: "Bad Request", detail: PASSWORD_DETAIL });
    }
    throw new ProblemError({
      status: 400,
      title: "Bad Request",
      detail: "That file is not a readable PDF.",
    });
  }

  const pages: ProcessedPage[] = [];
  try {
    for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex += 1) {
      const page = await doc.getPage(pageIndex + 1);
      const userUnit = page.userUnit || 1;
      const rotation = normalizeRotation(page.rotate);
      const viewport = page.getViewport({ scale: userUnit, rotation });
      const ops = await page.getOperatorList();
      const pageKind = classifyPage(ops.fnArray);
      const textContent = await page.getTextContent();
      const glyphs = glyphsFromTextItems(textContent.items);
      const text = textContent.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const parsed = parseScaleText(text);
      const thumbScale = THUMB_WIDTH / Math.max(viewport.width, 1);
      const thumbViewport = page.getViewport({ scale: userUnit * thumbScale, rotation });
      const canvas = createCanvas(Math.ceil(thumbViewport.width), Math.ceil(thumbViewport.height));
      const context = canvas.getContext("2d");
      // pdf.js image paints crash the Node canvas on this runtime. Vector pages
      // render here. Raster and mixed pages get a labeled preview; the browser
      // viewer still draws the real page with pdf.js.
      if (pageKind === "vector") {
        await page.render({
          canvasContext: context as never,
          viewport: thumbViewport,
        }).promise;
      } else {
        context.fillStyle = "#f4f1ea";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#1f1f1f";
        context.font = "12px sans-serif";
        context.fillText(pageKind === "mixed" ? "Mixed" : "Scan", 8, 20);
      }
      pages.push({
        pageIndex,
        name: sheetNameFromText(text, pageIndex),
        widthPt: viewport.width,
        heightPt: viewport.height,
        rotation,
        userUnit,
        pageKind,
        text,
        glyphs,
        titleBlockScale: parsed.labels[0] ?? null,
        titleBlockScales: parsed.labels,
        mixedScale: parsed.mixed,
        nts: parsed.nts,
        suggestedUnitsPerPt: parsed.suggestedUnitsPerPt,
        thumbnailPng: canvas.toBuffer("image/png"),
      });
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

/** Text positions only. Re-reading a schedule does not render thumbnails. */
export async function readPlanGlyphs(
  bytes: Buffer,
): Promise<{ pageIndex: number; glyphs: TextGlyph[] }[]> {
  ensurePdfWorker();
  let doc;
  try {
    doc = await getDocument(nodeDocumentParams(new Uint8Array(bytes))).promise;
  } catch (error) {
    if (isPasswordError(error)) {
      throw new ProblemError({ status: 400, title: "Bad Request", detail: PASSWORD_DETAIL });
    }
    throw new ProblemError({
      status: 400,
      title: "Bad Request",
      detail: "That file is not a readable PDF.",
    });
  }
  const pages: { pageIndex: number; glyphs: TextGlyph[] }[] = [];
  try {
    for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex += 1) {
      const page = await doc.getPage(pageIndex + 1);
      const textContent = await page.getTextContent();
      pages.push({ pageIndex, glyphs: glyphsFromTextItems(textContent.items) });
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

export async function performPlansetProcess(
  db: Kysely<Database>,
  message: PlansetProcessMessage,
  io: {
    readPdf?: (storageKey: string) => Promise<Buffer>;
    writeThumb?: (storageKey: string, png: Buffer) => Promise<void>;
  } = {},
): Promise<void> {
  const readPdf =
    io.readPdf ??
    ((storageKey: string) => getObject(storageKey, undefined, "That plan PDF is not in storage."));
  const writeThumb =
    io.writeThumb ??
    ((storageKey: string, png: Buffer) => putObject({ storageKey, body: png, mime: "image/png" }));

  const file = await withWorkspaceContext(db, message.workspaceId, async (trx) => {
    const takeoff = await trx
      .selectFrom("takeoff")
      .select(["id", "kind", "planset_file_id"])
      .where("id", "=", message.takeoffId)
      .executeTakeFirst();
    if (!takeoff || takeoff.kind !== "planset") {
      throw new ProblemError({
        status: 404,
        title: "Not Found",
        detail: "That takeoff was not found.",
      });
    }
    const row = await trx
      .selectFrom("file")
      .select(["id", "storage_key"])
      .where("id", "=", message.fileId)
      .executeTakeFirst();
    if (!row) {
      throw new ProblemError({
        status: 404,
        title: "Not Found",
        detail: "That file was not found.",
      });
    }
    await trx
      .updateTable("takeoff")
      .set({ planset_status: "processing", planset_error: null, planset_file_id: message.fileId })
      .where("id", "=", message.takeoffId)
      .execute();
    return row;
  });

  try {
    const bytes = await readPdf(file.storage_key);
    const pages = await readPlanPages(bytes);
    await withWorkspaceContext(db, message.workspaceId, async (trx) => {
      const preserved = await trx
        .selectFrom("schedule_draft")
        .innerJoin("planset_sheet", "planset_sheet.id", "schedule_draft.sheet_id")
        .selectAll("schedule_draft")
        .select(["planset_sheet.page_index as page_index"])
        .where("schedule_draft.takeoff_id", "=", message.takeoffId)
        .where("schedule_draft.status", "in", ["accepted", "dismissed"])
        .execute();
      await trx.deleteFrom("planset_sheet").where("takeoff_id", "=", message.takeoffId).execute();
      const stored: { id: string; pageIndex: number; glyphs: TextGlyph[] }[] = [];
      for (const page of pages) {
        const id = createId();
        const thumbnailKey = `workspaces/${message.workspaceId}/sheets/${id}.png`;
        await writeThumb(thumbnailKey, page.thumbnailPng);
        const suggested = page.suggestedUnitsPerPt !== null && !page.nts;
        await trx
          .insertInto("planset_sheet")
          .values({
            id,
            workspace_id: message.workspaceId,
            takeoff_id: message.takeoffId,
            file_id: message.fileId,
            page_index: page.pageIndex,
            name: page.name,
            width_pt: page.widthPt.toFixed(4),
            height_pt: page.heightPt.toFixed(4),
            rotation: page.rotation,
            user_unit: page.userUnit.toFixed(6),
            page_kind: page.pageKind,
            status: "processing",
            scale_state: suggested ? "suggested" : "unset",
            scale_units_per_pt: suggested ? (page.suggestedUnitsPerPt?.toFixed(8) ?? null) : null,
            scale_source: suggested ? "text_suggestion" : null,
            title_block_scale: page.titleBlockScale,
            title_block_scales: page.titleBlockScales,
            mixed_scale: page.mixedScale,
            nts: page.nts,
            thumbnail_key: thumbnailKey,
            created_by: message.actorMemberId,
          })
          .execute();
        await trx
          .updateTable("planset_sheet")
          .set({ status: "ready" })
          .where("id", "=", id)
          .execute();
        stored.push({ id, pageIndex: page.pageIndex, glyphs: page.glyphs });
      }
      const sheetByPage = new Map(stored.map((sheet) => [sheet.pageIndex, sheet.id]));
      for (const row of preserved) {
        const sheetId = sheetByPage.get(row.page_index);
        if (!sheetId) {
          continue;
        }
        await trx
          .insertInto("schedule_draft")
          .values({
            id: createId(),
            workspace_id: row.workspace_id,
            takeoff_id: message.takeoffId,
            sheet_id: sheetId,
            row_index: row.row_index,
            status: row.status,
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
            match_confidence: row.match_confidence,
            bbox_x: row.bbox_x,
            bbox_y: row.bbox_y,
            bbox_width: row.bbox_width,
            bbox_height: row.bbox_height,
            accepted_measurement_id: row.accepted_measurement_id,
            created_by: message.actorMemberId,
          })
          .execute();
      }
      await replaceScheduleDrafts(trx, {
        workspaceId: message.workspaceId,
        takeoffId: message.takeoffId,
        actorId: message.actorMemberId,
        sheets: stored,
      });
      await trx
        .updateTable("takeoff")
        .set({ planset_status: "ready", planset_error: null })
        .where("id", "=", message.takeoffId)
        .execute();
      await trx
        .updateTable("file")
        .set({ status: "ready" })
        .where("id", "=", message.fileId)
        .execute();
    });
  } catch (error) {
    const detail =
      error instanceof ProblemError
        ? (error.problemBody.detail ?? error.message)
        : "The plan PDF could not be processed.";
    await withWorkspaceContext(db, message.workspaceId, async (trx) => {
      await trx
        .updateTable("takeoff")
        .set({ planset_status: "failed", planset_error: detail })
        .where("id", "=", message.takeoffId)
        .execute();
    });
    throw error;
  }
}
