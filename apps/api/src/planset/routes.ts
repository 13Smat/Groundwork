import {
  calibrateScale,
  createId,
  disagreesByMoreThan,
  hasPermission,
  measureLengthM,
  parseScaleText,
  percentDelta,
  presetScaleUnitsPerPt,
  SCALE_CHECK_WARN_PCT,
  type PlansetScaleSource,
} from "@groundwork/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest, RawServerDefault } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Kysely, Transaction } from "kysely";
import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod/v4";

import type { Auth } from "../auth/auth.js";
import { requireActiveMember, requireSession, type MemberRow } from "../auth/guard.js";
import { workspaceIdFromHeader } from "../auth/hook.js";
import type { Database } from "../db/types.js";
import { withWorkspaceContext } from "../db/workspace.js";
import { ProblemError } from "../errors.js";
import { getObject, presignUpload, workspaceStorageKey } from "../storage/s3.js";
import { recomputeSheetMeasurements, sheetQuantities } from "../takeoff/sheet-measurements.js";
import {
  applyScale,
  conflict,
  getSheet,
  insertPlanFile,
  listSheets,
  markPlansetUploaded,
  notFound,
  presentSheet,
  recalcSheetTotals,
  requirePlansetTakeoff,
  writeSheetAudit,
} from "./data.js";
import { performPlansetProcess, readPlanGlyphs, type PlansetProcessMessage } from "./process.js";
import {
  acceptScheduleDraft,
  dismissScheduleDraft,
  listScheduleSheets,
  replaceScheduleDrafts,
} from "./schedule.js";
import { registerViewportRoutes } from "./viewports.js";

const TENANT = ["tenant-header"] as const;

type ApiApp = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;
type Trx = Transaction<Database>;

export type PlansetContext = {
  db: Kysely<Database>;
  authPool: pg.Pool;
  auth: Auth;
  dispatch?: (message: PlansetProcessMessage) => Promise<string>;
};

const idParams = z.object({ id: z.uuidv7() });

const sheetSchema = z.object({
  id: z.string(),
  takeoff_id: z.string(),
  file_id: z.string(),
  page_index: z.number().int(),
  name: z.string(),
  width_pt: z.string(),
  height_pt: z.string(),
  rotation: z.number().int(),
  user_unit: z.string(),
  page_kind: z.enum(["vector", "raster", "mixed"]),
  status: z.enum(["uploaded", "processing", "ready", "failed"]),
  scale_state: z.enum(["unset", "suggested", "confirmed"]),
  scale_units_per_pt: z.string().nullable(),
  scale_source: z.enum(["calibration", "preset", "text_suggestion", "copied"]).nullable(),
  title_block_scale: z.string().nullable(),
  title_block_scales: z.array(z.string()),
  mixed_scale: z.boolean(),
  nts: z.boolean(),
  scale_check_delta_pct: z.string().nullable(),
  scale_checked_at: z.string().nullable(),
  check_failed: z.boolean(),
  measuring_blocked: z.boolean(),
  measuring_blocked_reason: z.string().nullable(),
  thumbnail_url: z.string(),
});

const scheduleDraftSchema = z.object({
  id: z.string(),
  sheet_id: z.string(),
  row_index: z.number().int(),
  status: z.enum(["draft", "accepted", "dismissed"]),
  ambiguous: z.boolean(),
  review_reason: z.string().nullable(),
  quantity: z.string().nullable(),
  symbol: z.string().nullable(),
  botanical_name: z.string().nullable(),
  common_name: z.string().nullable(),
  size_label: z.string().nullable(),
  proposed_name: z.string().nullable(),
  matched_takeoff_item_id: z.string().nullable(),
  matched_catalog_item_id: z.string().nullable(),
  match_confidence: z.number().nullable(),
  bbox: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  accepted_measurement_id: z.string().nullable(),
});

const scheduleListSchema = z.object({
  sheets: z.array(
    z.object({
      sheet_id: z.string(),
      page_index: z.number().int(),
      outcome: z.enum(["extracted", "no_text_layer", "no_table", "needs_review"]),
      message: z.string().nullable(),
      rows: z.array(scheduleDraftSchema),
    }),
  ),
});

const acceptScheduleSchema = z.object({
  id: z.string(),
  status: z.literal("accepted"),
  takeoff_item_id: z.string(),
  measurement_id: z.string(),
  created_item: z.boolean(),
  quantity: z.string(),
});

function forbidden(): ProblemError {
  return new ProblemError({
    status: 403,
    title: "Forbidden",
    detail: "You do not have permission to do that.",
  });
}

function badRequest(detail: string): ProblemError {
  return new ProblemError({ status: 400, title: "Bad Request", detail });
}

function canRead(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "takeoff.*") || hasPermission(permissions, "takeoff.read");
}

function canWrite(permissions: readonly string[]): boolean {
  return hasPermission(permissions, "takeoff.*");
}

export async function registerPlansetRoutes(app: ApiApp, ctx: PlansetContext): Promise<void> {
  async function permissionsOf(trx: Trx, roleId: string): Promise<string[]> {
    const role = await trx
      .selectFrom("role")
      .select("permissions")
      .where("id", "=", roleId)
      .executeTakeFirst();
    return role?.permissions ?? [];
  }

  async function inWorkspace<T>(
    request: FastifyRequest,
    mode: "read" | "write",
    fn: (scope: { trx: Trx; workspaceId: string; member: MemberRow }) => Promise<T>,
  ): Promise<T> {
    const session = await requireSession(ctx.auth, request.headers);
    const workspaceId = workspaceIdFromHeader(request);
    const member = await requireActiveMember(ctx, session.id, workspaceId);
    return withWorkspaceContext(ctx.db, workspaceId, async (trx) => {
      const permissions = await permissionsOf(trx, member.role_id);
      if (mode === "write" ? !canWrite(permissions) : !canRead(permissions)) {
        throw forbidden();
      }
      return fn({ trx, workspaceId, member });
    });
  }

  app.post(
    "/takeoffs/:id/plansets",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          mime: z.literal("application/pdf"),
          bytes: z.number().int().positive().max(200_000_000).optional(),
        }),
        response: {
          201: z.object({
            file_id: z.string(),
            upload: z.object({
              url: z.string(),
              method: z.literal("PUT"),
              headers: z.object({ "content-type": z.string() }),
              expires_in_seconds: z.number().int(),
            }),
          }),
        },
      },
    },
    async (request, reply) => {
      const saved = await inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        const fileId = createId();
        const storageKey = workspaceStorageKey(workspaceId, fileId);
        await insertPlanFile(trx, {
          workspaceId,
          memberId: member.id,
          fileId,
          storageKey,
          mime: request.body.mime,
          bytes: request.body.bytes ?? null,
        });
        await markPlansetUploaded(trx, { takeoffId: takeoff.id, fileId });
        const upload = await presignUpload({ storageKey, mime: request.body.mime });
        return { fileId, upload };
      });
      return reply.status(201).send({
        file_id: saved.fileId,
        upload: {
          url: saved.upload.url,
          method: saved.upload.method,
          headers: saved.upload.headers,
          expires_in_seconds: saved.upload.expiresInSeconds,
        },
      });
    },
  );

  app.post(
    "/takeoffs/:id/plansets/process",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({ file_id: z.uuidv7() }),
        response: {
          202: z.object({
            status: z.enum(["uploaded", "processing", "ready", "failed"]),
          }),
        },
      },
    },
    async (request, reply) => {
      const message = await inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        if (takeoff.planset_file_id && takeoff.planset_file_id !== request.body.file_id) {
          throw conflict("That file is not the plan set for this takeoff.");
        }
        const file = await trx
          .selectFrom("file")
          .select("id")
          .where("id", "=", request.body.file_id)
          .executeTakeFirst();
        if (!file) {
          throw notFound("That file was not found.");
        }
        await trx
          .updateTable("takeoff")
          .set({ planset_status: "processing", planset_error: null })
          .where("id", "=", takeoff.id)
          .execute();
        return {
          workspaceId,
          takeoffId: takeoff.id,
          fileId: request.body.file_id,
          actorMemberId: member.id,
        };
      });
      if (ctx.dispatch) {
        await ctx.dispatch(message);
      } else {
        await performPlansetProcess(ctx.db, message);
      }
      return reply.status(202).send({ status: "processing" as const });
    },
  );

  app.get(
    "/takeoffs/:id/sheets",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: {
          200: z.object({
            status: z.enum(["uploaded", "processing", "ready", "failed"]).nullable(),
            error: z.string().nullable(),
            file_id: z.string().nullable(),
            sheets: z.array(sheetSchema),
          }),
        },
      },
    },
    async (request) =>
      inWorkspace(request, "read", async ({ trx }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        const sheets = await listSheets(trx, takeoff.id);
        return {
          status:
            takeoff.planset_status === "uploaded" ||
            takeoff.planset_status === "processing" ||
            takeoff.planset_status === "ready" ||
            takeoff.planset_status === "failed"
              ? takeoff.planset_status
              : null,
          error: takeoff.planset_error,
          file_id: takeoff.planset_file_id,
          sheets: sheets.map(presentSheet),
        };
      }),
  );

  app.get(
    "/sheets/:id",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: { 200: sheetSchema },
      },
    },
    async (request) =>
      inWorkspace(request, "read", async ({ trx }) =>
        presentSheet(await getSheet(trx, request.params.id)),
      ),
  );

  app.patch(
    "/sheets/:id",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          name: z.string().trim().min(1).max(200).optional(),
          nts: z.boolean().optional(),
          scale_units_per_pt: z.string().optional(),
          scale_source: z.enum(["calibration", "preset", "text_suggestion", "copied"]).optional(),
          preset: z.string().optional(),
          confirm: z.boolean().optional(),
          confirm_recalc: z.boolean().optional(),
        }),
        response: {
          200: sheetSchema.extend({
            warnings: z.array(z.string()),
            recalc: z
              .object({
                before: z.object({
                  area_m2: z.number(),
                  length_m: z.number(),
                  count: z.number(),
                }),
                after: z.object({
                  area_m2: z.number(),
                  length_m: z.number(),
                  count: z.number(),
                }),
              })
              .nullable(),
          }),
        },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const sheet = await getSheet(trx, request.params.id);
        const takeoff = await requirePlansetTakeoff(trx, sheet.takeoff_id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        const warnings: string[] = [];
        if (sheet.mixed_scale) {
          warnings.push(
            "This sheet lists more than one scale. Measure details on their own sheet.",
          );
        }
        let scale = request.body.scale_units_per_pt ?? null;
        let source = (request.body.scale_source ?? null) as PlansetScaleSource | null;
        if (request.body.preset) {
          scale = presetScaleUnitsPerPt(request.body.preset).toFixed(8);
          source = "preset";
        }
        if (scale !== null && (!Number.isFinite(Number(scale)) || Number(scale) <= 0)) {
          throw badRequest("Scale must be a positive number of meters per PDF point.");
        }
        const scaleChanged =
          sheet.scale_state === "confirmed" &&
          scale !== null &&
          sheet.scale_units_per_pt !== null &&
          Number(scale) !== Number(sheet.scale_units_per_pt);
        let recalc = null;
        if (scaleChanged) {
          if (request.body.confirm_recalc !== true) {
            throw conflict(
              "Changing a confirmed scale recomputes sheet measurements. Send confirm_recalc: true.",
            );
          }
          const quantities = await sheetQuantities(trx, sheet.id);
          recalc = recalcSheetTotals(quantities, Number(sheet.scale_units_per_pt), Number(scale));
          warnings.push("Sheet measurements were recomputed for the new scale.");
        }
        if (scale !== null) {
          const nextState = request.body.confirm === true ? "confirmed" : "suggested";
          await applyScale(trx, {
            sheet,
            scaleUnitsPerPt: scale,
            source: source ?? "preset",
            nextState,
            nts: request.body.nts,
            name: request.body.name,
          });
        } else if (request.body.confirm === true) {
          if (!sheet.scale_units_per_pt) {
            throw conflict("Set a scale before confirming it.");
          }
          await applyScale(trx, {
            sheet,
            scaleUnitsPerPt: sheet.scale_units_per_pt,
            source: sheet.scale_source ?? "preset",
            nextState: "confirmed",
            nts: request.body.nts,
            name: request.body.name,
          });
        } else if (request.body.name !== undefined || request.body.nts !== undefined) {
          await trx
            .updateTable("planset_sheet")
            .set({
              name: request.body.name ?? sheet.name,
              nts: request.body.nts ?? sheet.nts,
            })
            .where("id", "=", sheet.id)
            .execute();
        } else {
          throw badRequest("Nothing to update.");
        }
        if (scaleChanged && scale !== null) {
          await recomputeSheetMeasurements(trx, sheet.id, Number(scale));
        }
        const saved = await getSheet(trx, sheet.id);
        await writeSheetAudit(trx, {
          workspaceId,
          memberId: member.id,
          sheetId: sheet.id,
          action: "update",
          diff: { name: saved.name, scale_state: saved.scale_state, nts: saved.nts },
        });
        return { ...presentSheet(saved), warnings, recalc };
      }),
  );

  app.post(
    "/sheets/:id/calibrate",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          x1: z.number(),
          y1: z.number(),
          x2: z.number(),
          y2: z.number(),
          length: z.number().positive(),
          unit: z.enum(["ft", "m"]),
          confirm_recalc: z.boolean().optional(),
        }),
        response: {
          200: sheetSchema.extend({
            warnings: z.array(z.string()),
            half_size_warning: z.boolean(),
          }),
        },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const sheet = await getSheet(trx, request.params.id);
        const takeoff = await requirePlansetTakeoff(trx, sheet.takeoff_id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        if (sheet.nts) {
          throw conflict("This sheet is marked not to scale.");
        }
        if (
          sheet.scale_state === "confirmed" &&
          sheet.scale_units_per_pt &&
          request.body.confirm_recalc !== true
        ) {
          throw conflict(
            "Changing a confirmed scale recomputes sheet measurements. Send confirm_recalc: true.",
          );
        }
        let scale: number;
        try {
          scale = calibrateScale({
            a: { x: request.body.x1, y: request.body.y1 },
            b: { x: request.body.x2, y: request.body.y2 },
            length: request.body.length,
            unit: request.body.unit,
          });
        } catch (error) {
          throw badRequest(error instanceof Error ? error.message : "Calibration failed.");
        }
        const warnings: string[] = [];
        let halfSize = false;
        const titleScale = sheet.title_block_scale
          ? parseScaleText(sheet.title_block_scale).suggestedUnitsPerPt
          : null;
        if (titleScale !== null && disagreesByMoreThan(scale, titleScale)) {
          halfSize = true;
          warnings.push(
            "The calibrated scale disagrees with the title block by more than 2%. The sheet may be a half-size print. Calibration overrides the title block.",
          );
        }
        if (sheet.mixed_scale) {
          warnings.push(
            "This sheet lists more than one scale. Measure details on their own sheet.",
          );
        }
        warnings.push("Check a second known dimension.");
        const saved = await applyScale(trx, {
          sheet,
          scaleUnitsPerPt: scale.toFixed(8),
          source: "calibration",
          nextState: "confirmed",
        });
        if (
          sheet.scale_state === "confirmed" &&
          sheet.scale_units_per_pt &&
          Number(sheet.scale_units_per_pt) !== scale
        ) {
          await recomputeSheetMeasurements(trx, sheet.id, scale);
        }
        await writeSheetAudit(trx, {
          workspaceId,
          memberId: member.id,
          sheetId: sheet.id,
          action: "calibrate",
          diff: { scale_units_per_pt: saved.scale_units_per_pt },
        });
        return { ...presentSheet(saved), warnings, half_size_warning: halfSize };
      }),
  );

  app.post(
    "/sheets/:id/scale-check",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          x1: z.number(),
          y1: z.number(),
          x2: z.number(),
          y2: z.number(),
          length: z.number().positive(),
          unit: z.enum(["ft", "m"]),
        }),
        response: {
          200: sheetSchema.extend({
            measured: z.number(),
            warning: z.boolean(),
          }),
        },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const sheet = await getSheet(trx, request.params.id);
        const takeoff = await requirePlansetTakeoff(trx, sheet.takeoff_id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        if (!sheet.scale_units_per_pt) {
          throw conflict("Calibrate the sheet before checking a second dimension.");
        }
        const measuredM = measureLengthM(
          { x: request.body.x1, y: request.body.y1 },
          { x: request.body.x2, y: request.body.y2 },
          Number(sheet.scale_units_per_pt),
        );
        const knownM =
          request.body.unit === "ft" ? request.body.length * 0.3048 : request.body.length;
        const delta = percentDelta(measuredM, knownM);
        await trx
          .updateTable("planset_sheet")
          .set({
            scale_check_delta_pct: delta.toFixed(4),
            scale_checked_at: new Date(),
          })
          .where("id", "=", sheet.id)
          .execute();
        await writeSheetAudit(trx, {
          workspaceId,
          memberId: member.id,
          sheetId: sheet.id,
          action: "scale_check",
          diff: { scale_check_delta_pct: delta.toFixed(4) },
        });
        const saved = await getSheet(trx, sheet.id);
        return {
          ...presentSheet(saved),
          measured: request.body.unit === "ft" ? measuredM / 0.3048 : measuredM,
          warning: delta > SCALE_CHECK_WARN_PCT,
        };
      }),
  );

  app.post(
    "/takeoffs/:id/sheets/apply-scale",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          source_sheet_id: z.uuidv7(),
          sheet_ids: z.array(z.uuidv7()).min(1).max(200),
          confirm_sheet_ids: z.array(z.uuidv7()).optional(),
          confirm_recalc: z.boolean().optional(),
        }),
        response: { 200: z.object({ sheets: z.array(sheetSchema) }) },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        const source = await getSheet(trx, request.body.source_sheet_id);
        if (source.takeoff_id !== takeoff.id) {
          throw notFound("That sheet was not found.");
        }
        if (!source.scale_units_per_pt) {
          throw conflict("Set a scale on the source sheet first.");
        }
        const confirm = new Set(request.body.confirm_sheet_ids ?? []);
        const updated = [];
        for (const sheetId of request.body.sheet_ids) {
          const sheet = await getSheet(trx, sheetId);
          if (sheet.takeoff_id !== takeoff.id) {
            throw notFound("That sheet was not found.");
          }
          if (sheet.scale_state === "confirmed" && request.body.confirm_recalc !== true) {
            throw conflict(
              "Changing a confirmed scale recomputes sheet measurements. Send confirm_recalc: true.",
            );
          }
          const saved = await applyScale(trx, {
            sheet,
            scaleUnitsPerPt: source.scale_units_per_pt,
            source: "copied",
            nextState: confirm.has(sheetId) ? "confirmed" : "suggested",
          });
          if (
            sheet.scale_units_per_pt &&
            Number(sheet.scale_units_per_pt) !== Number(source.scale_units_per_pt)
          ) {
            await recomputeSheetMeasurements(trx, sheet.id, Number(source.scale_units_per_pt));
          }
          await writeSheetAudit(trx, {
            workspaceId,
            memberId: member.id,
            sheetId,
            action: "copy_scale",
            diff: { from: source.id, confirmed: confirm.has(sheetId) },
          });
          updated.push(presentSheet(saved));
        }
        return { sheets: updated };
      }),
  );

  app.get(
    "/takeoffs/:id/planset.pdf",
    {
      schema: { tags: [...TENANT], params: idParams },
    },
    async (request, reply) => {
      const file = await inWorkspace(request, "read", async ({ trx }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        if (!takeoff.planset_file_id) {
          throw notFound("That plan set was not found.");
        }
        const row = await trx
          .selectFrom("file")
          .select(["storage_key"])
          .where("id", "=", takeoff.planset_file_id)
          .executeTakeFirst();
        if (!row) {
          throw notFound("That plan set was not found.");
        }
        return row;
      });
      const bytes = await getObject(
        file.storage_key,
        undefined,
        "That plan PDF is not in storage.",
      );
      return reply.type("application/pdf").send(bytes);
    },
  );

  app.get(
    "/sheets/:id/pdf",
    {
      schema: { tags: [...TENANT], params: idParams },
    },
    async (request, reply) => {
      const file = await inWorkspace(request, "read", async ({ trx }) => {
        const sheet = await getSheet(trx, request.params.id);
        const row = await trx
          .selectFrom("file")
          .select(["storage_key"])
          .where("id", "=", sheet.file_id)
          .executeTakeFirst();
        if (!row) {
          throw notFound("That plan PDF was not found.");
        }
        return row;
      });
      const bytes = await getObject(
        file.storage_key,
        undefined,
        "That plan PDF is not in storage.",
      );
      return reply.type("application/pdf").send(bytes);
    },
  );

  app.get(
    "/sheets/:id/thumbnail",
    {
      schema: { tags: [...TENANT], params: idParams },
    },
    async (request, reply) => {
      const key = await inWorkspace(request, "read", async ({ trx }) => {
        const sheet = await getSheet(trx, request.params.id);
        if (!sheet.thumbnail_key) {
          throw notFound("That sheet thumbnail was not found.");
        }
        return sheet.thumbnail_key;
      });
      const bytes = await getObject(key, undefined, "That sheet thumbnail is not in storage.");
      return reply.type("image/png").send(bytes);
    },
  );

  app.get(
    "/takeoffs/:id/schedules",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: { 200: scheduleListSchema },
      },
    },
    async (request) =>
      inWorkspace(request, "read", async ({ trx }) => {
        await requirePlansetTakeoff(trx, request.params.id);
        return { sheets: await listScheduleSheets(trx, request.params.id) };
      }),
  );

  app.post(
    "/takeoffs/:id/schedules/extract",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({ sheet_id: z.uuidv7().optional() }),
        response: { 200: scheduleListSchema },
      },
    },
    async (request) => {
      const located = await inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const takeoff = await requirePlansetTakeoff(trx, request.params.id);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        if (!takeoff.planset_file_id) {
          throw notFound("That plan set was not found.");
        }
        const file = await trx
          .selectFrom("file")
          .select(["storage_key"])
          .where("id", "=", takeoff.planset_file_id)
          .executeTakeFirst();
        if (!file) {
          throw notFound("That plan set was not found.");
        }
        if (request.body.sheet_id) {
          const sheet = await trx
            .selectFrom("planset_sheet")
            .select(["id"])
            .where("id", "=", request.body.sheet_id)
            .where("takeoff_id", "=", takeoff.id)
            .executeTakeFirst();
          if (!sheet) {
            throw notFound("That sheet was not found.");
          }
        }
        return {
          workspaceId,
          takeoffId: takeoff.id,
          actorId: member.id,
          storageKey: file.storage_key,
          sheetId: request.body.sheet_id,
        };
      });
      const bytes = await getObject(
        located.storageKey,
        undefined,
        "That plan PDF is not in storage.",
      );
      const pages = await readPlanGlyphs(bytes);
      return inWorkspace(request, "write", async ({ trx }) => {
        const takeoff = await requirePlansetTakeoff(trx, located.takeoffId);
        if (takeoff.status === "final") {
          throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
        }
        const sheets = await trx
          .selectFrom("planset_sheet")
          .select(["id", "page_index"])
          .where("takeoff_id", "=", located.takeoffId)
          .execute();
        const wanted = located.sheetId
          ? sheets.filter((sheet) => sheet.id === located.sheetId)
          : sheets;
        const byPage = new Map(pages.map((page) => [page.pageIndex, page.glyphs]));
        await replaceScheduleDrafts(trx, {
          workspaceId: located.workspaceId,
          takeoffId: located.takeoffId,
          actorId: located.actorId,
          sheets: wanted.map((sheet) => ({
            id: sheet.id,
            pageIndex: sheet.page_index,
            glyphs: byPage.has(sheet.page_index) ? (byPage.get(sheet.page_index) ?? []) : null,
          })),
        });
        return { sheets: await listScheduleSheets(trx, located.takeoffId) };
      });
    },
  );

  app.post(
    "/schedule-drafts/:id/accept",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          quantity: z.string().trim().min(1).max(40).optional(),
          proposed_name: z.string().trim().min(1).max(200).optional(),
          takeoff_item_id: z.uuidv7().nullable().optional(),
        }),
        response: { 200: acceptScheduleSchema },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const permissions = await permissionsOf(trx, member.role_id);
        return acceptScheduleDraft(trx, {
          draftId: request.params.id,
          workspaceId,
          memberId: member.id,
          permissions,
          ...(request.body.quantity !== undefined ? { quantity: request.body.quantity } : {}),
          ...(request.body.proposed_name !== undefined
            ? { proposedName: request.body.proposed_name }
            : {}),
          ...(request.body.takeoff_item_id !== undefined
            ? { takeoffItemId: request.body.takeoff_item_id }
            : {}),
        });
      }),
  );

  app.post(
    "/schedule-drafts/:id/dismiss",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: { 200: z.object({ id: z.string(), status: z.literal("dismissed") }) },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx, workspaceId, member }) =>
        dismissScheduleDraft(trx, {
          draftId: request.params.id,
          workspaceId,
          memberId: member.id,
        }),
      ),
  );

  await registerViewportRoutes(app, inWorkspace);
}
