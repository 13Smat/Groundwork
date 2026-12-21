import type { SheetPoint, SnapTarget } from "@groundwork/shared";

type PdfOps = {
  constructPath: number;
  moveTo: number;
  lineTo: number;
  curveTo: number;
  rectangle: number;
  transform: number;
  save: number;
  restore: number;
};

type Matrix = [number, number, number, number, number, number];

function apply(matrix: Matrix, point: SheetPoint): SheetPoint {
  return [
    matrix[0] * point[0] + matrix[2] * point[1] + matrix[4],
    matrix[1] * point[0] + matrix[3] * point[1] + matrix[5],
  ];
}

function multiply(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function asNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => Number(item)).filter((item) => Number.isFinite(item));
}

/** Vector snap targets from a pdf.js operator list. Raster pages skip this. */
export function vectorsFromOperatorList(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PdfOps,
): SnapTarget {
  const vertices: SheetPoint[] = [];
  const edges: { start: SheetPoint; end: SheetPoint }[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];

  const addEdge = (start: SheetPoint, end: SheetPoint) => {
    const a = apply(ctm, start);
    const b = apply(ctm, end);
    vertices.push(a, b);
    edges.push({ start: a, end: b });
  };

  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === ops.save) {
      stack.push(ctm);
      continue;
    }
    if (fn === ops.restore) {
      ctm = stack.pop() ?? ctm;
      continue;
    }
    if (fn === ops.transform) {
      const nums = asNumbers(args);
      if (nums.length >= 6) {
        ctm = multiply(ctm, [nums[0]!, nums[1]!, nums[2]!, nums[3]!, nums[4]!, nums[5]!]);
      }
      continue;
    }
    if (fn !== ops.constructPath || !Array.isArray(args) || args.length < 2) {
      continue;
    }
    const pathOps = Array.isArray(args[0]) ? (args[0] as number[]) : [];
    const coords = asNumbers(args[1]);
    let cursor = 0;
    let current: SheetPoint | null = null;
    let start: SheetPoint | null = null;
    for (const pathOp of pathOps) {
      if (pathOp === ops.rectangle) {
        const x = coords[cursor++] ?? 0;
        const y = coords[cursor++] ?? 0;
        const w = coords[cursor++] ?? 0;
        const h = coords[cursor++] ?? 0;
        addEdge([x, y], [x + w, y]);
        addEdge([x + w, y], [x + w, y + h]);
        addEdge([x + w, y + h], [x, y + h]);
        addEdge([x, y + h], [x, y]);
        current = [x, y];
        start = current;
        continue;
      }
      if (pathOp === ops.moveTo) {
        current = [coords[cursor++] ?? 0, coords[cursor++] ?? 0];
        start = current;
        vertices.push(apply(ctm, current));
        continue;
      }
      if (pathOp === ops.lineTo) {
        const next: SheetPoint = [coords[cursor++] ?? 0, coords[cursor++] ?? 0];
        if (current) {
          addEdge(current, next);
        }
        current = next;
        continue;
      }
      if (pathOp === ops.curveTo) {
        cursor += 4;
        const next: SheetPoint = [coords[cursor++] ?? 0, coords[cursor++] ?? 0];
        if (current) {
          addEdge(current, next);
        }
        current = next;
      }
    }
    void start;
  }
  return { vertices, edges };
}
