import {
  calibrateScale,
  createId,
  measureLengthM,
  percentDelta,
  presetScaleUnitsPerPt,
  SCALE_CHECK_WARN_PCT,
  transitionPlansetScale,
  type PlansetScaleSource,
  type PlansetScaleState,
} from "@groundwork/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest, RawServerDefault } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { sql, type Transaction } from "kysely";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod/v4";

import type { MemberRow } from "../auth/guard.js";
import type { Database } from "../db/types.js";
import { ProblemError } from "../errors.js";
import { getObject } from "../storage/s3.js";
import { recomputeSheetMeasurements } from "../takeoff/sheet-measurements.js";
import { conflict, getSheet, notFound, requirePlansetTakeoff, type SheetRow } from "./data.js";
import { renderMarkedSheet } from "./markup-export.js";

const TENANT = ["tenant-header"] as const;

type ApiApp = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;
type Trx = Transaction<Database>;

export type WorkspaceScope = {
  trx: Trx;
  workspaceId: string;
  member: MemberRow;
};

type ViewportRow = {
  id: string;
  sheet_id: string;
  takeoff_id: string;
  name: string;
  min_x: string;
  min_y: string;
  max_x: string;
  max_y: string;
  priority: number;
  scale_state: PlansetScaleState;
  scale_units_per_pt: string | null;
  scale_source: PlansetScaleSource | null;
  nts: boolean;
  scale_check_delta_pct: string | null;
  scale_checked_at: Date | null;
};

const viewportSchema = z.object({
  id: z.string(),
  sheet_id: z.string(),
  takeoff_id: z.string(),
  name: z.string(),
  min_x: z.string(),
  min_y: z.string(),
  max_x: z.string(),
  max_y: z.string(),
  priority: z.number().int(),
  scale_state: z.enum(["unset", "suggested", "confirmed"]),
  scale_units_per_pt: z.string().nullable(),
  scale_source: z.enum(["calibration", "preset", "text_suggestion", "copied"]).nullable(),
  nts: z.boolean(),
  scale_check_delta_pct: z.string().nullable(),
  scale_checked_at: z.string().nullable(),
});

const idParams = z.object({ id: z.uuidv7() });

const bbox = {
  min_x: z.number(),
  min_y: z.number(),
  max_x: z.number(),
  max_y: z.number(),
};

function badRequest(detail: string): ProblemError {
  return new ProblemError({ status: 400, title: "Bad Request", detail });
}

function present(row: ViewportRow): z.infer<typeof viewportSchema> {
  return {
    id: row.id,
    sheet_id: row.sheet_id,
    takeoff_id: row.takeoff_id,
    name: row.name,
    min_x: row.min_x,
    min_y: row.min_y,
    max_x: row.max_x,
    max_y: row.max_y,
    priority: row.priority,
    scale_state: row.scale_state,
    scale_units_per_pt: row.scale_units_per_pt,
    scale_source: row.scale_source,
    nts: row.nts,
    scale_check_delta_pct: row.scale_check_delta_pct,
    scale_checked_at: row.scale_checked_at ? row.scale_checked_at.toISOString() : null,
  };
}

async function loadViewport(trx: Trx, id: string): Promise<ViewportRow> {
  const result = await sql<ViewportRow>`
    select
      id::text as id,
      sheet_id::text as sheet_id,
      takeoff_id::text as takeoff_id,
      name,
      min_x::text as min_x,
      min_y::text as min_y,
      max_x::text as max_x,
      max_y::text as max_y,
      priority,
      scale_state,
      scale_units_per_pt::text as scale_units_per_pt,
      scale_source,
      nts,
      scale_check_delta_pct::text as scale_check_delta_pct,
      scale_checked_at
    from sheet_viewport
    where id = ${id}::uuid
  `.execute(trx);
  const row = result.rows[0];
  if (!row) {
    throw notFound("That scale region was not found.");
  }
  return row;
}

async function listViewports(trx: Trx, sheetId: string): Promise<ViewportRow[]> {
  const result = await sql<ViewportRow>`
    select
      id::text as id,
      sheet_id::text as sheet_id,
      takeoff_id::text as takeoff_id,
      name,
      min_x::text as min_x,
      min_y::text as min_y,
      max_x::text as max_x,
      max_y::text as max_y,
      priority,
      scale_state,
      scale_units_per_pt::text as scale_units_per_pt,
      scale_source,
      nts,
      scale_check_delta_pct::text as scale_check_delta_pct,
      scale_checked_at
    from sheet_viewport
    where sheet_id = ${sheetId}::uuid
    order by name, id
  `.execute(trx);
  return result.rows;
}

function assertBox(minX: number, minY: number, maxX: number, maxY: number): void {
  if (!(maxX > minX && maxY > minY)) {
    throw badRequest("A scale region needs a box with a larger max than min.");
  }
}

async function assertDraft(trx: Trx, takeoffId: string): Promise<void> {
  const takeoff = await requirePlansetTakeoff(trx, takeoffId);
  if (takeoff.status === "final") {
    throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
  }
}

async function recomputeSheet(trx: Trx, sheet: SheetRow): Promise<void> {
  if (!sheet.scale_units_per_pt) {
    return;
  }
  await recomputeSheetMeasurements(trx, sheet.id, Number(sheet.scale_units_per_pt));
}

function needsRecalc(
  region: ViewportRow,
  nextScale: string | null,
  boxChanged: boolean,
  nts: boolean | undefined,
): boolean {
  if (region.scale_state !== "confirmed") {
    return false;
  }
  if (boxChanged) {
    return true;
  }
  if (nts !== undefined && nts !== region.nts) {
    return true;
  }
  return (
    nextScale !== null &&
    region.scale_units_per_pt !== null &&
    Number(nextScale) !== Number(region.scale_units_per_pt)
  );
}

export async function registerViewportRoutes(
  app: ApiApp,
  inWorkspace: <T>(
    request: FastifyRequest,
    mode: "read" | "write",
    fn: (scope: WorkspaceScope) => Promise<T>,
  ) => Promise<T>,
): Promise<void> {
  app.get(
    "/sheets/:id/viewports",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: { 200: z.object({ viewports: z.array(viewportSchema) }) },
      },
    },
    async (request) =>
      inWorkspace(request, "read", async ({ trx }) => {
        await getSheet(trx, request.params.id);
        const viewports = await listViewports(trx, request.params.id);
        return { viewports: viewports.map(present) };
      }),
  );

  app.post(
    "/sheets/:id/viewports",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          name: z.string().trim().min(1).max(200),
          ...bbox,
          priority: z.number().int().min(-1000).max(1000).optional(),
        }),
        response: { 201: viewportSchema },
      },
    },
    async (request, reply) => {
      const saved = await inWorkspace(request, "write", async ({ trx, workspaceId, member }) => {
        const sheet = await getSheet(trx, request.params.id);
        await assertDraft(trx, sheet.takeoff_id);
        assertBox(request.body.min_x, request.body.min_y, request.body.max_x, request.body.max_y);
        const id = createId();
        await sql`
          insert into sheet_viewport (
            id, workspace_id, takeoff_id, sheet_id, name,
            min_x, min_y, max_x, max_y, priority, created_by
          ) values (
            ${id}::uuid,
            ${workspaceId}::uuid,
            ${sheet.takeoff_id}::uuid,
            ${sheet.id}::uuid,
            ${request.body.name},
            ${request.body.min_x},
            ${request.body.min_y},
            ${request.body.max_x},
            ${request.body.max_y},
            ${request.body.priority ?? 0},
            ${member.id}
          )
        `.execute(trx);
        return loadViewport(trx, id);
      });
      return reply.status(201).send(present(saved));
    },
  );

  app.patch(
    "/viewports/:id",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        body: z.object({
          name: z.string().trim().min(1).max(200).optional(),
          ...{
            min_x: z.number().optional(),
            min_y: z.number().optional(),
            max_x: z.number().optional(),
            max_y: z.number().optional(),
          },
          priority: z.number().int().min(-1000).max(1000).optional(),
          nts: z.boolean().optional(),
          preset: z.string().optional(),
          scale_units_per_pt: z.string().optional(),
          scale_source: z.enum(["calibration", "preset", "text_suggestion", "copied"]).optional(),
          confirm: z.boolean().optional(),
          confirm_recalc: z.boolean().optional(),
        }),
        response: { 200: viewportSchema },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx }) => {
        const region = await loadViewport(trx, request.params.id);
        const sheet = await getSheet(trx, region.sheet_id);
        await assertDraft(trx, region.takeoff_id);
        const minX = request.body.min_x ?? Number(region.min_x);
        const minY = request.body.min_y ?? Number(region.min_y);
        const maxX = request.body.max_x ?? Number(region.max_x);
        const maxY = request.body.max_y ?? Number(region.max_y);
        assertBox(minX, minY, maxX, maxY);
        let scale = request.body.scale_units_per_pt ?? null;
        let source = request.body.scale_source ?? null;
        if (request.body.preset) {
          try {
            scale = presetScaleUnitsPerPt(request.body.preset).toFixed(8);
          } catch (error) {
            throw badRequest(error instanceof Error ? error.message : "Unknown scale preset.");
          }
          source = "preset";
        }
        if (scale !== null && (!Number.isFinite(Number(scale)) || Number(scale) <= 0)) {
          throw badRequest("Scale must be a positive number of meters per PDF point.");
        }
        const boxChanged =
          request.body.min_x !== undefined ||
          request.body.min_y !== undefined ||
          request.body.max_x !== undefined ||
          request.body.max_y !== undefined;
        if (
          needsRecalc(region, scale, boxChanged, request.body.nts) &&
          request.body.confirm_recalc !== true
        ) {
          throw conflict(
            "Changing a confirmed scale recomputes sheet measurements. Send confirm_recalc: true.",
          );
        }
        let nextState = region.scale_state;
        if (request.body.confirm === true) {
          if (!scale && !region.scale_units_per_pt) {
            throw conflict("Set a scale before confirming it.");
          }
          nextState = "confirmed";
        } else if (scale !== null && region.scale_state === "unset") {
          nextState = "suggested";
        }
        try {
          transitionPlansetScale(region.scale_state, nextState);
        } catch (error) {
          throw conflict(
            error instanceof Error ? error.message : "That scale change is not allowed.",
          );
        }
        await sql`
          update sheet_viewport
          set
            name = ${request.body.name ?? region.name},
            min_x = ${minX},
            min_y = ${minY},
            max_x = ${maxX},
            max_y = ${maxY},
            priority = ${request.body.priority ?? region.priority},
            nts = ${request.body.nts ?? region.nts},
            scale_units_per_pt = ${scale ?? region.scale_units_per_pt},
            scale_source = ${source ?? region.scale_source},
            scale_state = ${nextState}
          where id = ${region.id}::uuid
        `.execute(trx);
        const saved = await loadViewport(trx, region.id);
        const becameScale =
          saved.scale_state === "confirmed" &&
          (region.scale_state !== "confirmed" ||
            Number(saved.scale_units_per_pt) !== Number(region.scale_units_per_pt) ||
            saved.nts !== region.nts ||
            boxChanged ||
            saved.priority !== region.priority);
        if (becameScale || (region.scale_state === "confirmed" && boxChanged)) {
          await recomputeSheet(trx, sheet);
        }
        return present(saved);
      }),
  );

  app.delete(
    "/viewports/:id",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        response: { 200: z.object({ id: z.string() }) },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx }) => {
        const region = await loadViewport(trx, request.params.id);
        const sheet = await getSheet(trx, region.sheet_id);
        await assertDraft(trx, region.takeoff_id);
        await sql`delete from sheet_viewport where id = ${region.id}::uuid`.execute(trx);
        if (region.scale_state === "confirmed") {
          await recomputeSheet(trx, sheet);
        }
        return { id: region.id };
      }),
  );

  app.post(
    "/viewports/:id/calibrate",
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
        response: { 200: viewportSchema },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx }) => {
        const region = await loadViewport(trx, request.params.id);
        const sheet = await getSheet(trx, region.sheet_id);
        await assertDraft(trx, region.takeoff_id);
        if (
          region.scale_state === "confirmed" &&
          region.scale_units_per_pt &&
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
        transitionPlansetScale(region.scale_state, "confirmed");
        await sql`
          update sheet_viewport
          set
            scale_units_per_pt = ${scale.toFixed(8)},
            scale_source = 'calibration',
            scale_state = 'confirmed',
            nts = false
          where id = ${region.id}::uuid
        `.execute(trx);
        await recomputeSheet(trx, sheet);
        return present(await loadViewport(trx, region.id));
      }),
  );

  app.post(
    "/viewports/:id/scale-check",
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
          200: viewportSchema.extend({ measured: z.number(), warning: z.boolean() }),
        },
      },
    },
    async (request) =>
      inWorkspace(request, "write", async ({ trx }) => {
        const region = await loadViewport(trx, request.params.id);
        await assertDraft(trx, region.takeoff_id);
        if (!region.scale_units_per_pt) {
          throw conflict("Calibrate the scale region before checking a second dimension.");
        }
        const measuredM = measureLengthM(
          { x: request.body.x1, y: request.body.y1 },
          { x: request.body.x2, y: request.body.y2 },
          Number(region.scale_units_per_pt),
        );
        const knownM =
          request.body.unit === "ft" ? request.body.length * 0.3048 : request.body.length;
        const delta = percentDelta(measuredM, knownM);
        await sql`
          update sheet_viewport
          set scale_check_delta_pct = ${delta.toFixed(4)}, scale_checked_at = now()
          where id = ${region.id}::uuid
        `.execute(trx);
        const saved = await loadViewport(trx, region.id);
        return {
          ...present(saved),
          measured: request.body.unit === "ft" ? measuredM / 0.3048 : measuredM,
          warning: delta > SCALE_CHECK_WARN_PCT,
        };
      }),
  );

  app.get(
    "/sheets/:id/export",
    {
      schema: {
        tags: [...TENANT],
        params: idParams,
        querystring: z.object({ format: z.enum(["png", "pdf"]).optional() }),
      },
    },
    async (request, reply) => {
      const format = request.query.format ?? "png";
      const rendered = await inWorkspace(request, "read", async ({ trx }) => {
        const sheet = await getSheet(trx, request.params.id);
        const file = await trx
          .selectFrom("file")
          .select(["storage_key"])
          .where("id", "=", sheet.file_id)
          .executeTakeFirst();
        if (sheet.page_kind !== "vector") {
          throw new ProblemError({
            status: 422,
            title: "Unprocessable Content",
            detail:
              "A scanned or mixed sheet cannot be painted on the server. pdf.js image paints crash the Node canvas. Export the sheet from the office page, which draws the scan in the browser.",
          });
        }
        if (!file) {
          throw notFound("That plan PDF is not in storage.");
        }
        const pdf = await getObject(
          file.storage_key,
          undefined,
          "That plan PDF is not in storage.",
        );
        const regions = await listViewports(trx, sheet.id);
        const markups = await sql<{
          kind: string;
          label: string | null;
          geojson: string;
        }>`
          select kind, label, ST_AsGeoJSON(sheet_geom) as geojson
          from measurement
          where sheet_id = ${sheet.id}::uuid
            and sheet_geom is not null
        `.execute(trx);
        return renderMarkedSheet({
          pdf,
          pageIndex: sheet.page_index,
          pageKind: sheet.page_kind,
          widthPt: Number(sheet.width_pt),
          heightPt: Number(sheet.height_pt),
          regions: regions.map((region) => ({
            name: region.name,
            minX: Number(region.min_x),
            minY: Number(region.min_y),
            maxX: Number(region.max_x),
            maxY: Number(region.max_y),
          })),
          markups: markups.rows.map((row) => ({
            kind: row.kind,
            label: row.label,
            geometry: JSON.parse(row.geojson) as {
              type: "Polygon" | "LineString" | "Point";
              coordinates: never;
            },
          })),
        });
      });
      if (format === "pdf") {
        return reply
          .type("application/pdf")
          .header("content-disposition", 'attachment; filename="sheet.pdf"')
          .send(rendered.pdf);
      }
      return reply
        .type("image/png")
        .header("content-disposition", 'attachment; filename="sheet.png"')
        .send(rendered.png);
    },
  );
}
