import {
  measuringBlockedReason,
  metersToFeet,
  SCALE_PRESETS,
  type SnapTarget,
} from "@groundwork/shared";
import { Button, Dialog, DialogContent, SelectField, TextField } from "@groundwork/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { message } from "../crm/messages";
import { activeWorkspace, api, queryClient, type Me } from "../session";
import { loadPdfJs, localPdfDocumentParams } from "./pdfjs-local";
import { markupIdList, type TakeoffSearch } from "./search";
import { ScaleBadge } from "./scale-badge";
import {
  ScheduleReview,
  scheduleHighlightRect,
  type ScheduleBBox,
  type ScheduleSheet,
} from "./schedule-review";
import { SheetMarkup } from "./sheet-markup";
import { SheetSummary } from "./sheet-summary";
import { vectorsFromOperatorList } from "./sheet-vectors";
import type { SummaryItem, TakeoffItemRow } from "./types";

type Sheet = {
  id: string;
  page_index: number;
  name: string;
  width_pt: string;
  height_pt: string;
  status: string;
  scale_state: "unset" | "suggested" | "confirmed";
  scale_units_per_pt: string | null;
  scale_source: string | null;
  title_block_scale: string | null;
  mixed_scale: boolean;
  nts: boolean;
  check_failed: boolean;
  measuring_blocked: boolean;
  measuring_blocked_reason: string | null;
  thumbnail_url: string;
  page_kind: string;
};

type SheetList = {
  status: string | null;
  error: string | null;
  file_id: string | null;
  sheets: Sheet[];
};

type Point = { x: number; y: number };

async function authorizedFetch(path: string): Promise<Response> {
  const headers = new Headers();
  const me = queryClient.getQueryData<Me>(["me"]);
  const workspaceId = me ? activeWorkspace(me)?.workspace_id : undefined;
  if (workspaceId) {
    headers.set("x-workspace-id", workspaceId);
  }
  return fetch(path, { headers, credentials: "include" });
}

export function PlanSetPage({
  jobId,
  takeoffId,
  search = {},
}: {
  jobId: string;
  takeoffId: string;
  search?: TakeoffSearch;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const sheets = useQuery({
    queryKey: ["planset-sheets", takeoffId],
    queryFn: () => api<SheetList>(`/takeoffs/${takeoffId}/sheets`),
    refetchInterval: (query) =>
      query.state.data?.status === "processing" || query.state.data?.status === "uploaded"
        ? 1000
        : false,
  });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hiddenItemIds, setHiddenItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const items = useQuery({
    queryKey: ["takeoff-items"],
    queryFn: () => api<{ items: TakeoffItemRow[] }>("/takeoff-items"),
  });
  const summary = useQuery({
    queryKey: ["takeoff-summary", takeoffId],
    queryFn: () => api<{ items: SummaryItem[] }>(`/takeoffs/${takeoffId}/summary`),
  });
  const schedules = useQuery({
    queryKey: ["plan-schedules", takeoffId],
    queryFn: () => api<{ sheets: ScheduleSheet[] }>(`/takeoffs/${takeoffId}/schedules`),
    enabled: (sheets.data?.sheets.length ?? 0) > 0,
  });
  const highlightIds = useMemo(() => markupIdList(search.markups), [search.markups]);
  const sourceSheets = useMemo(() => {
    if (highlightIds.length === 0) {
      return [];
    }
    const wanted = new Set(highlightIds);
    const found = new Map<string, { id: string; name: string }>();
    for (const item of summary.data?.items ?? []) {
      for (const sheet of item.sheets ?? []) {
        if (!sheet.measurement_ids.some((id) => wanted.has(id))) {
          continue;
        }
        if (!found.has(sheet.sheet_id)) {
          found.set(sheet.sheet_id, { id: sheet.sheet_id, name: sheet.name });
        }
      }
    }
    return [...found.values()];
  }, [highlightIds, summary.data]);

  const requested = search.sheet ?? pickedId ?? sourceSheets[0]?.id ?? null;
  const current =
    sheets.data?.sheets.find((sheet) => sheet.id === requested) ?? sheets.data?.sheets[0] ?? null;
  const currentSchedule =
    schedules.data?.sheets.find((sheet) => sheet.sheet_id === current?.id) ?? null;

  useEffect(() => {
    if (sheets.data?.status === "ready") {
      void client.invalidateQueries({ queryKey: ["plan-schedules", takeoffId] });
    }
  }, [sheets.data?.status, takeoffId, client]);

  function refreshTotals() {
    void client.invalidateQueries({ queryKey: ["planset-sheets", takeoffId] });
    void client.invalidateQueries({ queryKey: ["takeoff-summary", takeoffId] });
  }

  async function extractSchedules() {
    setScheduleBusy(true);
    setError("");
    try {
      await api(`/takeoffs/${takeoffId}/schedules/extract`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await client.invalidateQueries({ queryKey: ["plan-schedules", takeoffId] });
    } catch (err) {
      setError(message(err, "Could not extract schedules."));
    } finally {
      setScheduleBusy(false);
    }
  }

  async function acceptDraft(id: string, body: { quantity: string; proposed_name: string }) {
    setScheduleBusy(true);
    setError("");
    try {
      await api(`/schedule-drafts/${id}/accept`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await client.invalidateQueries({ queryKey: ["plan-schedules", takeoffId] });
      await client.invalidateQueries({ queryKey: ["takeoff-summary", takeoffId] });
      await client.invalidateQueries({ queryKey: ["takeoff-items"] });
    } catch (err) {
      setError(message(err, "Could not accept this row."));
      throw err instanceof Error ? err : new Error("Could not accept this row.");
    } finally {
      setScheduleBusy(false);
    }
  }

  async function dismissDraft(id: string) {
    setScheduleBusy(true);
    setError("");
    try {
      await api(`/schedule-drafts/${id}/dismiss`, { method: "POST" });
      setSelectedDraftId(null);
      await client.invalidateQueries({ queryKey: ["plan-schedules", takeoffId] });
    } catch (err) {
      setError(message(err, "Could not dismiss this row."));
      throw err instanceof Error ? err : new Error("Could not dismiss this row.");
    } finally {
      setScheduleBusy(false);
    }
  }

  function openSheet(sheetId: string) {
    setPickedId(sheetId);
    void navigate({
      to: "/jobs/$jobId/takeoffs/$takeoffId",
      params: { jobId, takeoffId },
      search: { ...search, sheet: sheetId },
      replace: true,
    });
  }

  function locate(sheetId: string, measurementIds: readonly string[]) {
    setPickedId(sheetId);
    void navigate({
      to: "/jobs/$jobId/takeoffs/$takeoffId",
      params: { jobId, takeoffId },
      search: { sheet: sheetId, markups: measurementIds.join(",") },
      replace: true,
    });
  }

  function toggleItem(takeoffItemId: string) {
    setHiddenItemIds((currentIds) => {
      const next = new Set(currentIds);
      if (next.has(takeoffItemId)) {
        next.delete(takeoffItemId);
      } else {
        next.add(takeoffItemId);
      }
      return next;
    });
  }

  async function onUpload(file: File) {
    setError("");
    setUploading(true);
    try {
      const started = await api<{
        file_id: string;
        upload: { url: string; method: "PUT"; headers: { "content-type": string } };
      }>(`/takeoffs/${takeoffId}/plansets`, {
        method: "POST",
        body: JSON.stringify({ mime: "application/pdf", bytes: file.size }),
      });
      const put = await fetch(started.upload.url, {
        method: "PUT",
        headers: started.upload.headers,
        body: file,
      });
      if (!put.ok) {
        throw new Error("The plan PDF did not upload.");
      }
      await api(`/takeoffs/${takeoffId}/plansets/process`, {
        method: "POST",
        body: JSON.stringify({ file_id: started.file_id }),
      });
      await client.invalidateQueries({ queryKey: ["planset-sheets", takeoffId] });
    } catch (err) {
      setError(message(err, "Could not upload the plan PDF."));
    } finally {
      setUploading(false);
    }
  }

  if (sheets.isLoading) {
    return <p>Loading the plan set.</p>;
  }
  if (sheets.isError) {
    return (
      <p role="alert" className="text-accent">
        {message(sheets.error, "Could not load the plan set.")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">Plan set</h2>
      <p className="max-w-prose text-base leading-relaxed">
        Upload a plan PDF. Pages stay on this site. Confirm each sheet scale before measuring.
      </p>
      <label className="flex max-w-md flex-col gap-1 text-sm font-semibold">
        Plan PDF
        <input
          type="file"
          accept="application/pdf"
          className="min-h-11 text-base"
          disabled={uploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void onUpload(file);
            }
          }}
        />
      </label>
      {uploading ? <p>Uploading the plan PDF.</p> : null}
      {error ? (
        <p role="alert" className="text-accent">
          {error}
        </p>
      ) : null}
      {sheets.data?.status === "processing" ? <p>Processing sheets.</p> : null}
      {sheets.data?.error ? (
        <p role="alert" className="text-accent">
          {sheets.data.error}
        </p>
      ) : null}
      {sheets.data && sheets.data.sheets.length === 0 && sheets.data.status !== "processing" ? (
        <p>No sheets yet.</p>
      ) : null}
      {sheets.data && sheets.data.sheets.length > 0 ? (
        <div className="flex flex-col gap-4 lg:flex-row">
          <nav aria-label="Sheets" className="flex gap-2 overflow-x-auto lg:w-56 lg:flex-col">
            {sheets.data.sheets.map((sheet) => (
              <button
                key={sheet.id}
                type="button"
                className="flex min-h-11 min-w-40 flex-col items-start gap-1 rounded-md border border-line p-2 text-left"
                aria-current={current?.id === sheet.id ? "page" : undefined}
                data-sheet={sheet.id}
                onClick={() => openSheet(sheet.id)}
              >
                <SheetThumb sheet={sheet} />
                <span className="font-semibold">{sheet.name}</span>
                <ScaleBadge sheet={sheet} />
              </button>
            ))}
          </nav>
          {current ? (
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              {highlightIds.length > 0 && sourceSheets.length > 0 ? (
                <nav aria-label="Source sheets" className="flex flex-wrap gap-2">
                  {sourceSheets.map((sheet) => (
                    <Button
                      key={sheet.id}
                      type="button"
                      variant={current.id === sheet.id ? "primary" : "secondary"}
                      aria-current={current.id === sheet.id ? "page" : undefined}
                      onClick={() => locate(sheet.id, highlightIds)}
                    >
                      {sheet.name}
                    </Button>
                  ))}
                </nav>
              ) : null}
              <SheetViewer
                key={current.id}
                takeoffId={takeoffId}
                sheet={current}
                sheets={sheets.data.sheets}
                items={items.data?.items ?? []}
                highlightIds={highlightIds}
                hiddenItemIds={hiddenItemIds}
                focusToken={
                  highlightIds.length > 0 ? `${current.id}:${highlightIds.join(",")}` : ""
                }
                onOpen={openSheet}
                onChanged={refreshTotals}
                onSaved={refreshTotals}
                scheduleBBox={
                  currentSchedule?.rows.find((row) => row.id === selectedDraftId)?.bbox ?? null
                }
              />
              <ScheduleReview
                sheet={currentSchedule}
                selectedId={selectedDraftId}
                busy={scheduleBusy}
                onSelect={setSelectedDraftId}
                onExtract={() => {
                  void extractSchedules();
                }}
                onAccept={acceptDraft}
                onDismiss={dismissDraft}
              />
              <SheetSummary
                items={summary.data?.items ?? []}
                hiddenItemIds={hiddenItemIds}
                onToggleItem={toggleItem}
                onLocate={locate}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SheetThumb({ sheet }: { sheet: Sheet }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    void authorizedFetch(sheet.thumbnail_url)
      .then(async (response) => {
        if (!response.ok) {
          return;
        }
        url = URL.createObjectURL(await response.blob());
        setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [sheet.thumbnail_url]);
  if (!src) {
    return <span className="block h-20 w-16 bg-line" aria-hidden="true" />;
  }
  return <img src={src} alt="" className="h-20 w-16 object-contain" />;
}

function SheetViewer({
  takeoffId,
  sheet,
  sheets,
  items,
  highlightIds,
  hiddenItemIds,
  focusToken,
  onOpen,
  onChanged,
  onSaved,
  scheduleBBox,
}: {
  takeoffId: string;
  sheet: Sheet;
  sheets: Sheet[];
  items: TakeoffItemRow[];
  highlightIds: readonly string[];
  hiddenItemIds: ReadonlySet<string>;
  focusToken: string;
  onOpen: (id: string) => void;
  onChanged: () => void;
  onSaved: () => void;
  scheduleBBox: ScheduleBBox | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageReady, setPageReady] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"idle" | "calibrate" | "check">("idle");
  const [points, setPoints] = useState<Point[]>([]);
  const [dialog, setDialog] = useState<"calibrate" | "check" | "apply" | null>(null);
  const [length, setLength] = useState("100");
  const [unit, setUnit] = useState<"ft" | "m">("ft");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [applyIds, setApplyIds] = useState<string[]>([]);
  const [confirmIds, setConfirmIds] = useState<string[]>([]);
  const [nts, setNts] = useState(sheet.nts);
  const viewportRef = useRef<{
    convertToPdfPoint: (x: number, y: number) => number[];
    convertToViewportPoint: (x: number, y: number) => number[];
    width: number;
    height: number;
    scale: number;
  } | null>(null);
  const [viewport, setViewport] = useState<{
    convertToPdfPoint: (x: number, y: number) => number[];
    convertToViewportPoint: (x: number, y: number) => number[];
    width: number;
    height: number;
    scale: number;
  } | null>(null);
  const [vectors, setVectors] = useState<SnapTarget>({ vertices: [], edges: [] });
  const scheduleBox = useMemo(() => {
    if (!scheduleBBox || !viewport) {
      return null;
    }
    return scheduleHighlightRect(scheduleBBox, (x, y) => viewport.convertToViewportPoint(x, y));
  }, [scheduleBBox, viewport]);

  useEffect(() => {
    let cancelled = false;
    async function draw() {
      setPageReady(false);
      const response = await authorizedFetch(`/takeoffs/${takeoffId}/planset.pdf`);
      if (!response.ok) {
        throw new Error("Could not load the plan PDF.");
      }
      const data = new Uint8Array(await response.arrayBuffer());
      const pdfjs = await loadPdfJs();
      const doc = await pdfjs.getDocument(localPdfDocumentParams(data)).promise;
      const page = await doc.getPage(sheet.page_index + 1);
      const canvas = canvasRef.current;
      if (!canvas || cancelled) {
        await doc.destroy();
        return;
      }
      const viewport = page.getViewport({ scale: 1.15 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("Could not draw the sheet.");
      }
      await page.render({ canvasContext: context, viewport }).promise;
      viewportRef.current = viewport;
      setViewport(viewport);
      if (sheet.page_kind === "vector") {
        const list = await page.getOperatorList();
        const pdfjs = await loadPdfJs();
        setVectors(
          vectorsFromOperatorList(list.fnArray, list.argsArray, {
            constructPath: pdfjs.OPS.constructPath,
            moveTo: pdfjs.OPS.moveTo,
            lineTo: pdfjs.OPS.lineTo,
            curveTo: pdfjs.OPS.curveTo,
            rectangle: pdfjs.OPS.rectangle,
            transform: pdfjs.OPS.transform,
            save: pdfjs.OPS.save,
            restore: pdfjs.OPS.restore,
          }),
        );
      } else {
        setVectors({ vertices: [], edges: [] });
      }
      await doc.destroy();
      if (!cancelled) {
        setPageReady(true);
      }
    }
    void draw().catch((err: unknown) => {
      if (!cancelled) {
        setError(message(err, "Could not draw the sheet."));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [takeoffId, sheet.page_index, sheet.page_kind, mode]);

  function onCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
    if (mode === "idle") {
      return;
    }
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const pdf = viewport.convertToPdfPoint(x, y);
    const next = [...points, { x: pdf[0] ?? 0, y: pdf[1] ?? 0 }];
    setPoints(next);
    if (next.length === 2) {
      setDialog(mode === "calibrate" ? "calibrate" : "check");
    }
  }

  async function submitCalibration() {
    if (points.length < 2) {
      return;
    }
    try {
      const result = await api<Sheet & { warnings: string[] }>(`/sheets/${sheet.id}/calibrate`, {
        method: "POST",
        body: JSON.stringify({
          x1: points[0]?.x,
          y1: points[0]?.y,
          x2: points[1]?.x,
          y2: points[1]?.y,
          length: Number(length),
          unit,
          confirm_recalc: sheet.scale_state === "confirmed",
        }),
      });
      setWarnings(result.warnings);
      setDialog(null);
      setMode("check");
      setPoints([]);
      onChanged();
    } catch (err) {
      setError(message(err, "Could not calibrate the sheet."));
    }
  }

  async function submitCheck() {
    if (points.length < 2) {
      return;
    }
    try {
      const result = await api<
        Sheet & { warning: boolean; measured: number; scale_check_delta_pct: string }
      >(`/sheets/${sheet.id}/scale-check`, {
        method: "POST",
        body: JSON.stringify({
          x1: points[0]?.x,
          y1: points[0]?.y,
          x2: points[1]?.x,
          y2: points[1]?.y,
          length: Number(length),
          unit,
        }),
      });
      setWarnings(
        result.warning
          ? [
              `The second dimension is off by ${result.scale_check_delta_pct}%. Area error is roughly twice the linear error.`,
            ]
          : [`Second dimension measures ${result.measured.toFixed(2)} ${unit}.`],
      );
      setDialog(null);
      setMode("idle");
      setPoints([]);
      onChanged();
    } catch (err) {
      setError(message(err, "Could not check the second dimension."));
    }
  }

  const blocked = measuringBlockedReason({
    status: sheet.status,
    scaleState: sheet.scale_state,
    nts: sheet.nts,
  });

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">{sheet.name}</h3>
        <ScaleBadge sheet={sheet} />
        <label className="flex items-center gap-2 text-sm font-semibold">
          Page
          <select
            className="min-h-11 rounded-md border border-line px-2"
            value={sheet.id}
            onChange={(event) => onOpen(event.target.value)}
          >
            {sheets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {sheet.mixed_scale ? (
        <p role="status">
          This sheet lists more than one scale. Measure details on their own sheet.
        </p>
      ) : null}
      {warnings.map((warning) => (
        <p key={warning} role="status">
          {warning}
        </p>
      ))}
      {error ? (
        <p role="alert" className="text-accent">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={() => {
            setMode("calibrate");
            setPoints([]);
            setWarnings(["Click two points on a known dimension."]);
          }}
        >
          Calibrate scale
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setMode("check");
            setPoints([]);
            setWarnings(["Check a second known dimension."]);
          }}
        >
          Check second dimension
        </Button>
        <SelectField
          id="scale-preset"
          label="Title-block preset"
          defaultValue=""
          onChange={(event) => {
            const preset = event.target.value;
            if (!preset) {
              return;
            }
            void api(`/sheets/${sheet.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                preset,
                ...(sheet.scale_state === "confirmed"
                  ? { confirm: true, confirm_recalc: true }
                  : {}),
              }),
            })
              .then(() => onChanged())
              .catch((err: unknown) => setError(message(err, "Could not apply the preset.")));
          }}
        >
          <option value="">Choose a preset</option>
          {SCALE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </SelectField>
        <Button
          type="button"
          variant="secondary"
          disabled={sheet.scale_state === "unset"}
          onClick={() => {
            void api(`/sheets/${sheet.id}`, {
              method: "PATCH",
              body: JSON.stringify({ confirm: true }),
            })
              .then(() => onChanged())
              .catch((err: unknown) => setError(message(err, "Could not confirm the scale.")));
          }}
        >
          Confirm scale
        </Button>
        <Button type="button" variant="secondary" onClick={() => setDialog("apply")}>
          Apply this scale to sheets…
        </Button>
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={nts}
            onChange={(event) => {
              const next = event.target.checked;
              setNts(next);
              void api(`/sheets/${sheet.id}`, {
                method: "PATCH",
                body: JSON.stringify({ nts: next }),
              })
                .then(() => onChanged())
                .catch((err: unknown) => {
                  setNts(sheet.nts);
                  setError(message(err, "Could not update NTS."));
                });
            }}
          />
          Not to scale
        </label>
      </div>
      {blocked ? (
        <p role="status">{blocked}</p>
      ) : (
        <p role="status">Scale is confirmed. Draw areas, lengths, and counts on the sheet.</p>
      )}
      {sheet.scale_units_per_pt ? (
        <p>
          Scale is {metersToFeet(Number(sheet.scale_units_per_pt) * 72).toFixed(2)} ft per inch.
        </p>
      ) : null}
      {mode === "idle" ? (
        <SheetMarkup
          takeoffId={takeoffId}
          sheetId={sheet.id}
          scaleUnitsPerPt={sheet.scale_units_per_pt ? Number(sheet.scale_units_per_pt) : null}
          pageKind={sheet.page_kind}
          blocked={blocked !== null}
          blockedReason={blocked}
          viewport={viewport}
          vectors={vectors}
          items={items}
          highlightIds={highlightIds}
          hiddenItemIds={hiddenItemIds}
          focusToken={focusToken}
          scheduleBox={scheduleBox}
          onSaved={onSaved}
        >
          <canvas
            ref={canvasRef}
            aria-label={`${sheet.name} drawing`}
            className="max-w-full"
            onClick={onCanvasClick}
          />
        </SheetMarkup>
      ) : (
        <div className="relative inline-block max-w-full overflow-auto border border-line">
          <canvas
            ref={canvasRef}
            aria-label={`${sheet.name} drawing`}
            className="max-w-full"
            onClick={onCanvasClick}
          />
        </div>
      )}
      {pageReady ? <p>Sheet ready</p> : <p>Drawing the sheet.</p>}
      <Dialog
        open={dialog === "calibrate" || dialog === "check"}
        onOpenChange={() => setDialog(null)}
      >
        <DialogContent
          title={dialog === "check" ? "Check a second known dimension" : "Calibrate scale"}
          description="Enter the real length of the two points you clicked."
        >
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (dialog === "check") {
                void submitCheck();
              } else {
                void submitCalibration();
              }
            }}
          >
            <TextField
              id="known-length"
              label="Known length"
              value={length}
              onChange={(event) => setLength(event.target.value)}
            />
            <SelectField
              id="known-unit"
              label="Unit"
              value={unit}
              onChange={(event) => setUnit(event.target.value === "m" ? "m" : "ft")}
            >
              <option value="ft">ft</option>
              <option value="m">m</option>
            </SelectField>
            <Button type="submit">Save</Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "apply"} onOpenChange={() => setDialog(null)}>
        <DialogContent
          title="Apply this scale to sheets"
          description="Copied sheets stay unverified until each one is confirmed."
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="font-semibold">Sheets</legend>
            {sheets
              .filter((item) => item.id !== sheet.id)
              .map((item) => (
                <label key={item.id} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={applyIds.includes(item.id)}
                    onChange={(event) => {
                      setApplyIds((current) =>
                        event.target.checked
                          ? [...current, item.id]
                          : current.filter((id) => id !== item.id),
                      );
                    }}
                  />
                  {item.name}
                  <input
                    type="checkbox"
                    checked={confirmIds.includes(item.id)}
                    onChange={(event) => {
                      setConfirmIds((current) =>
                        event.target.checked
                          ? [...current, item.id]
                          : current.filter((id) => id !== item.id),
                      );
                    }}
                  />
                  Confirm now
                </label>
              ))}
          </fieldset>
          <Button
            type="button"
            onClick={() => {
              void api(`/takeoffs/${takeoffId}/sheets/apply-scale`, {
                method: "POST",
                body: JSON.stringify({
                  source_sheet_id: sheet.id,
                  sheet_ids: applyIds,
                  confirm_sheet_ids: confirmIds,
                }),
              })
                .then(() => {
                  setDialog(null);
                  onChanged();
                })
                .catch((err: unknown) => setError(message(err, "Could not copy the scale.")));
            }}
          >
            Apply scale
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
