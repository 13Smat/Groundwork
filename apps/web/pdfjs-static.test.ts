import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";

import { servePdfjsAsset } from "./pdfjs-static";

class FakeResponse extends Writable {
  statusCode = 200;
  headersSent = false;
  chunks: Buffer[] = [];
  headers: Record<string, string> = {};

  setHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  end(): this {
    this.headersSent = true;
    return super.end();
  }

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.headersSent = true;
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
}

describe("pdf.js static files", () => {
  it("returns 404 for a directory and serves a file", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "pdfjs-"));
    mkdirSync(path.join(root, "cmaps"));
    writeFileSync(path.join(root, "note.txt"), "cmap");
    const directory = new FakeResponse();
    let continued = false;
    servePdfjsAsset(root, "/cmaps/", directory as never, () => {
      continued = true;
    });
    expect(directory.statusCode).toBe(404);
    expect(continued).toBe(false);

    const file = new FakeResponse();
    servePdfjsAsset(root, "/note.txt", file as never, () => {
      throw new Error("A file should be served.");
    });
    await new Promise((resolve) => file.on("finish", resolve));
    expect(Buffer.concat(file.chunks).toString("utf8")).toBe("cmap");
  });
});
