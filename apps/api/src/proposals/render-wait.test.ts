import { describe, expect, it, vi } from "vitest";

import { ProblemError } from "../errors.js";
import { pollRenderedPdf } from "./render.js";

describe("proposal render wait", () => {
  it("returns the stored error as soon as the render job has failed", async () => {
    const sleep = vi.fn(() => Promise.reject(new Error("sleep should not run")));
    const log = vi.fn();
    const readProposal = vi.fn();
    await expect(
      pollRenderedPdf({
        timeoutMs: 45_000,
        sleep,
        log,
        readProposal,
        readJob: async () => ({
          state: "failed",
          output: { message: "Chromium is not installed.", stack: "Error\n    at render" },
        }),
      }),
    ).rejects.toMatchObject({
      statusCode: 500,
      problemBody: { detail: "The proposal PDF failed: Chromium is not installed." },
    });
    expect(sleep).not.toHaveBeenCalled();
    expect(readProposal).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    const logged = log.mock.calls[0]?.[0] as { stack?: string };
    expect(logged.stack).toContain("at render");
  });

  it("keeps waiting while the job is still active", async () => {
    const sleep = vi.fn(async () => undefined);
    let reads = 0;
    const fileId = await pollRenderedPdf({
      timeoutMs: 45_000,
      sleep,
      log: vi.fn(),
      readJob: async () => ({ state: "active", output: {} }),
      readProposal: async () => {
        reads += 1;
        return reads === 1
          ? { status: "draft", pdf_file_id: null }
          : { status: "rendered", pdf_file_id: "file-1" };
      },
      now: (() => {
        let tick = 0;
        return () => {
          tick += 1;
          return tick;
        };
      })(),
    });
    expect(fileId).toBe("file-1");
    expect(sleep).toHaveBeenCalledOnce();
  });

  it("uses ProblemError for a failed job", async () => {
    try {
      await pollRenderedPdf({
        timeoutMs: 1,
        sleep: async () => undefined,
        log: vi.fn(),
        readProposal: async () => undefined,
        readJob: async () => ({ state: "cancelled", output: "worker stopped" }),
        now: () => 0,
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProblemError);
    }
  });
});
