import {
  createId,
  flattenSheetGeom,
  moveSheetVertex,
  orthoPoint,
  pointInSheetGeom,
  quantityFromSheetMarkup,
  sheetGeomTargets,
  snapSheetPoint,
  translateSheetGeom,
  type SheetCurve,
  type SheetGeom,
  type SheetPoint,
  type SnapTarget,
} from "@groundwork/shared";
import { Button, Dialog, DialogContent } from "@groundwork/ui";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from "react";

import { api } from "../session";
import { itemColor } from "./quantities";
import type { MeasureKind, TakeoffItemRow } from "./types";

export type SheetFeature = {
  id: string;
  itemId: string;
  kind: MeasureKind;
  geom: SheetGeom;
  curves: SheetCurve[];
  saved: boolean;
};

type Tool = "select" | "polygon" | "cutout" | "curve" | "line" | "count";

const NO_HIGHLIGHTS: readonly string[] = [];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON";
}

function markupBounds(
  features: readonly SheetFeature[],
  viewport: Viewport,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const feature of features) {
    const flat = flattenSheetGeom(feature.geom, feature.curves);
    const rings =
      flat.type === "Point"
        ? [[flat.coordinates]]
        : flat.type === "LineString"
          ? [flat.coordinates]
          : flat.coordinates;
    for (const ring of rings) {
      for (const point of ring) {
        const view = viewport.convertToViewportPoint(point[0], point[1]);
        const x = view[0] ?? 0;
        const y = view[1] ?? 0;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
}

type Viewport = {
  convertToPdfPoint: (x: number, y: number) => number[];
  convertToViewportPoint: (x: number, y: number) => number[];
  width: number;
  height: number;
  scale: number;
};

type Drag =
  | { kind: "pan"; x: number; y: number; panX: number; panY: number }
  | { kind: "vertex"; id: string; ring: number; index: number }
  | { kind: "move"; id: string; last: SheetPoint }
  | { kind: "curve"; id: string; curveIndex: number };

const SNAP_PT = 8;
const HIT_PT = 10;

function closeRing(points: SheetPoint[]): SheetPoint[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first) {
    return points;
  }
  if (last && last[0] === first[0] && last[1] === first[1]) {
    return points;
  }
  return [...points, first];
}

function featureKey(features: readonly SheetFeature[]): string {
  return JSON.stringify(features);
}

function nearestVertex(
  geom: SheetGeom,
  point: SheetPoint,
  tolerance: number,
): { ring: number; index: number } | null {
  const paths =
    geom.type === "Point"
      ? [[geom.coordinates]]
      : geom.type === "LineString"
        ? [geom.coordinates]
        : geom.coordinates;
  let best: { ring: number; index: number } | null = null;
  let bestDist = tolerance;
  paths.forEach((path, ring) => {
    path.forEach((vertex, index) => {
      const dist = Math.hypot(vertex[0] - point[0], vertex[1] - point[1]);
      if (dist <= bestDist) {
        best = { ring, index };
        bestDist = dist;
      }
    });
  });
  return best;
}

function nearestSegment(
  geom: SheetGeom,
  point: SheetPoint,
): { ring: number; segment: number } | null {
  if (geom.type === "Point") {
    return null;
  }
  const paths = geom.type === "LineString" ? [geom.coordinates] : geom.coordinates;
  let best: { ring: number; segment: number } | null = null;
  let bestDist = Infinity;
  paths.forEach((path, ring) => {
    const last = geom.type === "Polygon" ? path.length - 1 : path.length - 1;
    const count = geom.type === "Polygon" ? last : path.length - 1;
    for (let segment = 0; segment < count; segment += 1) {
      const start = path[segment];
      const end = path[segment + 1];
      if (!start || !end) {
        continue;
      }
      const dist = Math.hypot(
        point[0] - (start[0] + end[0]) / 2,
        point[1] - (start[1] + end[1]) / 2,
      );
      if (dist < bestDist) {
        best = { ring, segment };
        bestDist = dist;
      }
    }
  });
  return best;
}

export function SheetMarkup({
  takeoffId,
  sheetId,
  scaleUnitsPerPt,
  pageKind,
  blocked,
  blockedReason,
  viewport,
  vectors,
  items,
  children,
  highlightIds = NO_HIGHLIGHTS,
  hiddenItemIds,
  focusToken = "",
  scheduleBox = null,
  onSaved,
}: {
  takeoffId: string;
  sheetId: string;
  scaleUnitsPerPt: number | null;
  pageKind: string;
  blocked: boolean;
  blockedReason: string | null;
  viewport: Viewport | null;
  vectors: SnapTarget;
  items: TakeoffItemRow[];
  children: ReactNode;
  highlightIds?: readonly string[];
  hiddenItemIds?: ReadonlySet<string>;
  focusToken?: string;
  scheduleBox?: { x: number; y: number; width: number; height: number } | null;
  onSaved?: () => void;
}) {
  const [features, setFeatures] = useState<SheetFeature[]>([]);
  const [past, setPast] = useState<SheetFeature[][]>([]);
  const [future, setFuture] = useState<SheetFeature[][]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [itemId, setItemId] = useState<string>("");
  const [draft, setDraft] = useState<SheetPoint[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapOn, setSnapOn] = useState(true);
  const [snapOverride, setSnapOverride] = useState(false);
  const [ortho, setOrtho] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [help, setHelp] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoomAttempt, setZoomAttempt] = useState({ token: "", count: 0 });
  const zoomedToken = useRef("");
  const attempt = zoomAttempt.token === focusToken ? zoomAttempt.count : 0;
  const drag = useRef<Drag | null>(null);
  const dragStart = useRef<SheetFeature[] | null>(null);
  const deleted = useRef<string[]>([]);
  const surfaceRef = useRef<HTMLDivElement>(null);

  const activeItems = items.filter((item) => item.archived_at === null);
  const active = activeItems.find((item) => item.id === itemId) ?? activeItems[0] ?? null;

  useEffect(() => {
    let cancelled = false;
    void api<{
      features: Array<{
        id: string;
        geometry: SheetGeom;
        properties: {
          takeoff_item_id: string;
          kind: MeasureKind;
          sheet_id: string | null;
          sheet_curves?: SheetCurve[];
        };
      }>;
    }>(`/takeoffs/${takeoffId}/measurements`)
      .then((collection) => {
        if (cancelled) {
          return;
        }
        setFeatures(
          collection.features
            .filter((feature) => feature.properties.sheet_id === sheetId)
            .map((feature) => ({
              id: feature.id,
              itemId: feature.properties.takeoff_item_id,
              kind: feature.properties.kind,
              geom: feature.geometry,
              curves: feature.properties.sheet_curves ?? [],
              saved: true,
            })),
        );
        setPast([]);
        setFuture([]);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load sheet measurements.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [takeoffId, sheetId]);

  useEffect(() => {
    if (!focusToken || zoomedToken.current === focusToken || !viewport) {
      return;
    }
    const targets = features.filter((feature) => highlightIds.includes(feature.id));
    if (targets.length === 0) {
      return;
    }
    const surface = surfaceRef.current;
    const parent = surface?.parentElement;
    if (!surface || !parent || parent.clientWidth < 8 || parent.clientHeight < 8) {
      if (attempt < 8) {
        const frame = requestAnimationFrame(() => {
          setZoomAttempt({ token: focusToken, count: attempt + 1 });
        });
        return () => cancelAnimationFrame(frame);
      }
      return;
    }
    const bounds = markupBounds(targets, viewport);
    if (!bounds) {
      return;
    }
    const pad = 24;
    const minX = bounds.minX - pad;
    const minY = bounds.minY - pad;
    const maxX = bounds.maxX + pad;
    const maxY = bounds.maxY + pad;
    const scaleX = surface.offsetWidth / viewport.width;
    const scaleY = surface.offsetHeight / viewport.height;
    const boxWidth = Math.max(1, (maxX - minX) * scaleX);
    const boxHeight = Math.max(1, (maxY - minY) * scaleY);
    const nextZoom = Math.min(
      4,
      Math.max(
        0.4,
        Math.min(parent.clientWidth / boxWidth, parent.clientHeight / boxHeight) * 0.85,
      ),
    );
    const centerX = ((minX + maxX) / 2) * scaleX;
    const centerY = ((minY + maxY) / 2) * scaleY;
    zoomedToken.current = focusToken;
    setZoom(nextZoom);
    setPan({
      x: parent.clientWidth / 2 - centerX * nextZoom,
      y: parent.clientHeight / 2 - centerY * nextZoom,
    });
  }, [focusToken, features, highlightIds, viewport, attempt]);

  const snapEnabled = (snapOn && !snapOverride) || (!snapOn && snapOverride);
  const vectorSnap = pageKind === "vector";

  const targets = useMemo(() => {
    const vertices: SheetPoint[] = [];
    const edges: SnapTarget["edges"] = [];
    if (vectorSnap) {
      vertices.push(...vectors.vertices);
      edges.push(...vectors.edges);
    }
    for (const feature of features) {
      const next = sheetGeomTargets(flattenSheetGeom(feature.geom, feature.curves));
      vertices.push(...next.vertices);
      edges.push(...next.edges);
    }
    return { vertices, edges };
  }, [features, vectorSnap, vectors]);

  function remember(next: SheetFeature[]) {
    if (featureKey(features) === featureKey(next)) {
      return;
    }
    setPast((current) => [...current, features]);
    setFuture([]);
    setFeatures(next);
  }

  function pdfFromEvent(event: { clientX: number; clientY: number }): SheetPoint | null {
    const surface = surfaceRef.current;
    if (!surface || !viewport) {
      return null;
    }
    const rect = surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return null;
    }
    const x = ((event.clientX - rect.left) / rect.width) * viewport.width;
    const y = ((event.clientY - rect.top) / rect.height) * viewport.height;
    const pdf = viewport.convertToPdfPoint(x, y);
    return [pdf[0] ?? 0, pdf[1] ?? 0];
  }

  function placePoint(raw: SheetPoint, from: SheetPoint | null): SheetPoint {
    let point = raw;
    if (from && ortho) {
      point = orthoPoint(from, point, true);
    }
    if (snapEnabled) {
      point = snapSheetPoint(point, targets, SNAP_PT / (viewport?.scale ?? 1));
    }
    return point;
  }

  function finishDraft() {
    if (!active || blocked) {
      return;
    }
    if (tool === "polygon" && draft.length >= 3) {
      remember([
        ...features,
        {
          id: createId(),
          itemId: active.id,
          kind: "area",
          geom: { type: "Polygon", coordinates: [closeRing(draft)] },
          curves: [],
          saved: false,
        },
      ]);
    } else if (tool === "line" && draft.length >= 2) {
      remember([
        ...features,
        {
          id: createId(),
          itemId: active.id,
          kind: "length",
          geom: { type: "LineString", coordinates: draft },
          curves: [],
          saved: false,
        },
      ]);
    } else if (tool === "cutout" && draft.length >= 3 && selectedId) {
      const hole = closeRing(draft);
      remember(
        features.map((feature) => {
          if (feature.id !== selectedId || feature.geom.type !== "Polygon") {
            return feature;
          }
          return {
            ...feature,
            geom: { type: "Polygon", coordinates: [...feature.geom.coordinates, hole] },
            saved: false,
          };
        }),
      );
    }
    setDraft([]);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button === 1 || spaceDown) {
      drag.current = { kind: "pan", x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
      event.preventDefault();
      return;
    }
    if (blocked || !viewport) {
      return;
    }
    const raw = pdfFromEvent(event);
    if (!raw) {
      return;
    }
    const last = draft[draft.length - 1] ?? null;
    const point = placePoint(raw, last);
    if (tool === "count") {
      const countItem =
        active?.measure_kind === "count"
          ? active
          : (activeItems.find((item) => item.measure_kind === "count") ?? null);
      if (!countItem) {
        setError("Pick a count takeoff item before dropping markers.");
        return;
      }
      if (countItem.id !== itemId) {
        setItemId(countItem.id);
      }
      remember([
        ...features,
        {
          id: createId(),
          itemId: countItem.id,
          kind: "count",
          geom: { type: "Point", coordinates: point },
          curves: [],
          saved: false,
        },
      ]);
      return;
    }
    if (tool === "select") {
      const selected = features.find((feature) => feature.id === selectedId);
      if (selected) {
        const handle = selected.curves.findIndex((curve) => {
          const control = curve.controls[0];
          return control && Math.hypot(control[0] - point[0], control[1] - point[1]) < HIT_PT;
        });
        if (handle >= 0) {
          dragStart.current = features;
          drag.current = { kind: "curve", id: selected.id, curveIndex: handle };
          return;
        }
        const vertex = nearestVertex(selected.geom, point, HIT_PT);
        if (vertex) {
          dragStart.current = features;
          drag.current = {
            kind: "vertex",
            id: selected.id,
            ring: vertex.ring,
            index: vertex.index,
          };
          return;
        }
      }
      const hit = [...features].reverse().find((feature) => {
        if (hiddenItemIds?.has(feature.itemId)) {
          return false;
        }
        const vertex = nearestVertex(feature.geom, point, HIT_PT);
        return (
          vertex !== null || pointInSheetGeom(point, flattenSheetGeom(feature.geom, feature.curves))
        );
      });
      setSelectedId(hit?.id ?? null);
      if (hit) {
        dragStart.current = features;
        drag.current = { kind: "move", id: hit.id, last: point };
      }
      return;
    }
    if (tool === "curve") {
      const targetId = selectedId ?? features[features.length - 1]?.id ?? null;
      if (!targetId) {
        return;
      }
      remember(
        features.map((feature) => {
          if (feature.id !== targetId) {
            return feature;
          }
          const segment = nearestSegment(feature.geom, point);
          if (!segment) {
            return feature;
          }
          const curves = feature.curves.filter(
            (curve) => !(curve.ring === segment.ring && curve.segment === segment.segment),
          );
          curves.push({
            ring: segment.ring,
            segment: segment.segment,
            kind: "quad",
            controls: [point],
          });
          return { ...feature, curves, saved: false };
        }),
      );
      setSelectedId(targetId);
      return;
    }
    if (tool === "polygon" || tool === "line" || tool === "cutout") {
      setDraft((current) => [...current, point]);
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) {
      return;
    }
    if (current.kind === "pan") {
      setPan({
        x: current.panX + (event.clientX - current.x),
        y: current.panY + (event.clientY - current.y),
      });
      return;
    }
    const raw = pdfFromEvent(event);
    if (!raw) {
      return;
    }
    if (current.kind === "vertex") {
      const point = placePoint(raw, null);
      setFeatures((rows) =>
        rows.map((feature) =>
          feature.id === current.id
            ? {
                ...feature,
                geom: moveSheetVertex(feature.geom, current.ring, current.index, point),
                saved: false,
              }
            : feature,
        ),
      );
      return;
    }
    if (current.kind === "move") {
      const dx = raw[0] - current.last[0];
      const dy = raw[1] - current.last[1];
      current.last = raw;
      setFeatures((rows) =>
        rows.map((feature) =>
          feature.id === current.id
            ? {
                ...feature,
                geom: translateSheetGeom(feature.geom, dx, dy),
                curves: feature.curves.map((curve) => ({
                  ...curve,
                  controls: curve.controls.map(
                    (control) => [control[0] + dx, control[1] + dy] as SheetPoint,
                  ),
                })),
                saved: false,
              }
            : feature,
        ),
      );
      return;
    }
    if (current.kind === "curve") {
      setFeatures((rows) =>
        rows.map((feature) => {
          if (feature.id !== current.id) {
            return feature;
          }
          const curves = feature.curves.map((curve, index) =>
            index === current.curveIndex ? { ...curve, controls: [raw] } : curve,
          );
          return { ...feature, curves, saved: false };
        }),
      );
    }
  }

  function onPointerUp() {
    const current = drag.current;
    const before = dragStart.current;
    drag.current = null;
    dragStart.current = null;
    if (current && current.kind !== "pan" && before) {
      setFeatures((rows) => {
        if (featureKey(before) !== featureKey(rows)) {
          setPast((history) => [...history, before]);
          setFuture([]);
        }
        return rows;
      });
    }
  }

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const next = Math.min(4, Math.max(0.4, zoom * (event.deltaY < 0 ? 1.1 : 0.9)));
    setZoom(next);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Shift") {
        setOrtho(true);
      }
      if (event.key === "Alt") {
        setSnapOverride(true);
      }
      if (event.code === "Space") {
        if (isTypingTarget(event.target)) {
          return;
        }
        setSpaceDown(true);
        event.preventDefault();
      }
      if (event.key === "Backspace" && draft.length > 0) {
        event.preventDefault();
        setDraft((current) => current.slice(0, -1));
      }
      if (event.key === "Enter") {
        finishDraft();
      }
      if (event.key === "Escape") {
        setDraft([]);
        setSelectedId(null);
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedId &&
        draft.length === 0
      ) {
        const current = features.find((feature) => feature.id === selectedId);
        if (current?.saved) {
          deleted.current.push(current.id);
        }
        remember(features.filter((feature) => feature.id !== selectedId));
        setSelectedId(null);
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "z") {
        event.preventDefault();
        setPast((history) => {
          const previous = history[history.length - 1];
          if (!previous) {
            return history;
          }
          setFuture((next) => [features, ...next]);
          setFeatures(previous);
          return history.slice(0, -1);
        });
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "y") {
        event.preventDefault();
        setFuture((history) => {
          const next = history[0];
          if (!next) {
            return history;
          }
          setPast((prev) => [...prev, features]);
          setFeatures(next);
          return history.slice(1);
        });
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === "Shift") {
        setOrtho(false);
      }
      if (event.key === "Alt") {
        setSnapOverride(false);
      }
      if (event.code === "Space") {
        setSpaceDown(false);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  async function save() {
    setError("");
    try {
      for (const id of deleted.current) {
        await api(`/measurements/${id}`, { method: "DELETE" });
      }
      deleted.current = [];
      await api(`/takeoffs/${takeoffId}/measurements`, {
        method: "PUT",
        body: JSON.stringify({
          features: features.map((feature) => ({
            id: feature.id,
            takeoff_item_id: feature.itemId,
            kind: feature.kind,
            sheet_id: sheetId,
            sheet_geom: feature.geom,
            sheet_curves: feature.curves,
          })),
        }),
      });
      setFeatures((current) => current.map((feature) => ({ ...feature, saved: true })));
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save sheet measurements.");
    }
  }

  const tally = active
    ? features.filter((feature) => feature.itemId === active.id && feature.kind === "count").length
    : 0;

  function pathFor(feature: SheetFeature): string {
    if (!viewport) {
      return "";
    }
    const flat = flattenSheetGeom(feature.geom, feature.curves);
    const toView = (point: SheetPoint) => viewport.convertToViewportPoint(point[0], point[1]);
    if (flat.type === "Point") {
      return "";
    }
    const rings = flat.type === "Polygon" ? flat.coordinates : [flat.coordinates];
    return rings
      .map((ring) =>
        ring
          .map((point, index) => {
            const view = toView(point);
            return `${index === 0 ? "M" : "L"} ${view[0]} ${view[1]}`;
          })
          .join(" "),
      )
      .join(" ");
  }

  const selected = features.find((feature) => feature.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" aria-label="Measuring tools">
        {(
          [
            ["select", "Select"],
            ["polygon", "Polygon"],
            ["cutout", "Cutout"],
            ["curve", "Curve"],
            ["line", "Line"],
            ["count", "Count"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            variant={tool === id ? "primary" : "secondary"}
            disabled={blocked}
            onClick={() => {
              setTool(id);
              setDraft([]);
              if (id === "count") {
                const countItem = activeItems.find((item) => item.measure_kind === "count");
                if (countItem) {
                  setItemId(countItem.id);
                }
              }
            }}
          >
            {label}
          </Button>
        ))}
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={snapOn}
            onChange={(event) => setSnapOn(event.target.checked)}
          />
          Snap
        </label>
        <Button
          type="button"
          variant="secondary"
          disabled={past.length === 0}
          onClick={() => {
            const previous = past[past.length - 1];
            if (!previous) {
              return;
            }
            setFuture((next) => [features, ...next]);
            setPast((history) => history.slice(0, -1));
            setFeatures(previous);
          }}
        >
          Undo
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={future.length === 0}
          onClick={() => {
            const next = future[0];
            if (!next) {
              return;
            }
            setPast((history) => [...history, features]);
            setFuture((history) => history.slice(1));
            setFeatures(next);
          }}
        >
          Redo
        </Button>
        <Button type="button" variant="secondary" onClick={() => setHelp(true)}>
          Sheet shortcuts
        </Button>
        <Button type="button" disabled={blocked} onClick={() => void save()}>
          Save measurements
        </Button>
      </div>
      <label className="flex max-w-md flex-col gap-1 text-sm font-semibold">
        Takeoff item
        <select
          className="min-h-11 rounded-md border border-line px-2"
          value={active?.id ?? ""}
          onChange={(event) => setItemId(event.target.value)}
        >
          {activeItems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {blockedReason ? <p role="status">{blockedReason}</p> : null}
      {active?.measure_kind === "count" ? (
        <p role="status">
          Count for {active.name} on this sheet: {tally}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-accent">
          {error}
        </p>
      ) : null}
      <div
        className="relative max-h-[70vh] overflow-hidden border border-line"
        onWheel={onWheel}
        data-sheet-zoom={zoom.toFixed(2)}
        data-sheet-pan={`${Math.round(pan.x)},${Math.round(pan.y)}`}
      >
        <div
          ref={surfaceRef}
          tabIndex={0}
          aria-label="Sheet drawing surface"
          className="relative inline-block origin-top-left"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {children}
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox={viewport ? `0 0 ${viewport.width} ${viewport.height}` : undefined}
            aria-hidden="true"
          >
            {scheduleBox ? (
              <rect
                data-schedule-highlight="true"
                x={scheduleBox.x}
                y={scheduleBox.y}
                width={scheduleBox.width}
                height={scheduleBox.height}
                fill="#111"
                fillOpacity={0.12}
                stroke="#111"
                strokeWidth={3}
              />
            ) : null}
            {features.map((feature, index) => {
              if (hiddenItemIds?.has(feature.itemId)) {
                return null;
              }
              const color = itemColor(
                activeItems.find((item) => item.id === feature.itemId)?.color ?? null,
                index,
              );
              const highlighted = highlightIds.includes(feature.id);
              if (feature.geom.type === "Point" && viewport) {
                const view = viewport.convertToViewportPoint(
                  feature.geom.coordinates[0],
                  feature.geom.coordinates[1],
                );
                return (
                  <circle
                    key={feature.id}
                    data-markup={feature.id}
                    data-highlighted={highlighted ? "true" : undefined}
                    cx={view[0]}
                    cy={view[1]}
                    r={highlighted ? 8 : 5}
                    fill={color}
                    stroke={highlighted ? "#111" : "none"}
                    strokeWidth={highlighted ? 2 : 0}
                    opacity={0.9}
                  />
                );
              }
              return (
                <path
                  key={feature.id}
                  data-markup={feature.id}
                  data-highlighted={highlighted ? "true" : undefined}
                  d={pathFor(feature)}
                  fill={feature.kind === "area" ? color : "none"}
                  fillOpacity={highlighted ? 0.55 : 0.25}
                  fillRule="evenodd"
                  stroke={selectedId === feature.id || highlighted ? "#111" : color}
                  strokeWidth={highlighted ? 4 : 2}
                />
              );
            })}
            {selected && viewport
              ? (selected.geom.type === "Polygon"
                  ? selected.geom.coordinates
                  : selected.geom.type === "LineString"
                    ? [selected.geom.coordinates]
                    : [[selected.geom.coordinates]]
                ).flatMap((ring, ringIndex) =>
                  ring.map((point, index) => {
                    const view = viewport.convertToViewportPoint(point[0], point[1]);
                    return (
                      <rect
                        key={`v-${ringIndex}-${index}`}
                        x={view[0]! - 3}
                        y={view[1]! - 3}
                        width={6}
                        height={6}
                        fill="#fff"
                        stroke="#111"
                      />
                    );
                  }),
                )
              : null}
            {selected && viewport
              ? selected.curves.map((curve, index) => {
                  const control = curve.controls[0];
                  if (!control) {
                    return null;
                  }
                  const view = viewport.convertToViewportPoint(control[0], control[1]);
                  return (
                    <circle
                      key={`c-${index}`}
                      cx={view[0]}
                      cy={view[1]}
                      r={5}
                      fill="#f2c200"
                      stroke="#111"
                    />
                  );
                })
              : null}
            {draft.length > 0 && viewport
              ? draft.map((point, index) => {
                  const view = viewport.convertToViewportPoint(point[0], point[1]);
                  return <circle key={`d-${index}`} cx={view[0]} cy={view[1]} r={3} fill="#111" />;
                })
              : null}
          </svg>
        </div>
      </div>
      <ul className="text-sm">
        {features.map((feature) => {
          const quantity =
            scaleUnitsPerPt === null
              ? null
              : quantityFromSheetMarkup(feature.geom, scaleUnitsPerPt, feature.curves);
          return (
            <li key={feature.id}>
              {feature.kind}
              {quantity?.value_m2
                ? ` ${(quantity.value_m2 / (0.3048 * 0.3048)).toFixed(1)} ft²`
                : ""}
              {quantity?.value_m ? ` ${(quantity.value_m / 0.3048).toFixed(1)} ft` : ""}
              {quantity?.count ? ` ${quantity.count}` : ""}
            </li>
          );
        })}
      </ul>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent
          title="Sheet shortcuts"
          description="Keyboard and pointer shortcuts for drawing on a plan sheet."
        >
          <ul className="list-disc space-y-2 pl-5">
            <li>Shift locks the next point to 45 degrees.</li>
            <li>Backspace removes the last vertex. Enter finishes. Escape cancels.</li>
            <li>Space or middle-drag pans. The wheel zooms.</li>
            <li>Delete removes the selected measurement.</li>
            <li>Select a measurement to drag a vertex, move the shape, or drag a curve handle.</li>
            <li>Snap pulls to drawing lines on vector sheets and to existing measurements.</li>
            <li>Hold Alt to invert snap while the key is down.</li>
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
