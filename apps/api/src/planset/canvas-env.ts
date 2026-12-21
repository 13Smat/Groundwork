import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";

/**
 * Node 24 provides Path2D and may provide ImageData. pdf.js will use those
 * constructors, and @napi-rs/canvas then rejects the objects or crashes while
 * painting an image. Install the canvas constructors before pdf.js loads.
 */
const globals = globalThis as typeof globalThis & {
  DOMMatrix: typeof DOMMatrix;
  ImageData: typeof ImageData;
  Path2D: typeof Path2D;
};
globals.DOMMatrix = DOMMatrix;
globals.ImageData = ImageData;
globals.Path2D = Path2D;
