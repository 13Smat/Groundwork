import "./canvas-env.js";

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { getDocument, GlobalWorkerOptions, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);

let workerReady = false;

function pdfjsRoot(): string {
  return path.dirname(require.resolve("pdfjs-dist/package.json"));
}

export function ensurePdfWorker(): void {
  if (workerReady) {
    return;
  }
  GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ).href;
  workerReady = true;
}

export function nodeDocumentParams(data: Uint8Array): {
  data: Uint8Array;
  disableFontFace: boolean;
  isEvalSupported: boolean;
  useSystemFonts: boolean;
  password: string;
  standardFontDataUrl: string;
  cMapUrl: string;
  cMapPacked: boolean;
} {
  const root = pdfjsRoot();
  return {
    data,
    disableFontFace: true,
    isEvalSupported: false,
    useSystemFonts: false,
    password: "",
    standardFontDataUrl: `${path.join(root, "standard_fonts")}${path.sep}`,
    cMapUrl: `${path.join(root, "cmaps")}${path.sep}`,
    cMapPacked: true,
  };
}

export { getDocument, OPS };

export const PASSWORD_DETAIL =
  "This PDF is password-protected. Remove the password and upload it again.";

export function isPasswordError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String(error.name) : "";
  const message = "message" in error ? String(error.message) : "";
  return name === "PasswordException" || /password/i.test(message);
}
