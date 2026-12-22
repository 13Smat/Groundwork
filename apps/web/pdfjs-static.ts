import { createReadStream, existsSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";

/**
 * Serve one bundled pdf.js file. A directory path returns 404 instead of
 * opening a read stream, which throws EISDIR and can take down the dev server.
 */
export function servePdfjsAsset(
  root: string,
  url: string | undefined,
  res: ServerResponse,
  next: () => void,
): void {
  const rel = decodeURIComponent((url ?? "/").split("?")[0] ?? "/");
  const file = path.normalize(path.join(root, rel));
  if ((file !== root && !file.startsWith(root + path.sep)) || !existsSync(file)) {
    next();
    return;
  }
  let stat;
  try {
    stat = statSync(file);
  } catch {
    next();
    return;
  }
  if (!stat.isFile()) {
    res.statusCode = 404;
    res.end();
    return;
  }
  res.setHeader("content-type", "application/octet-stream");
  const stream = createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.destroy();
  });
  stream.pipe(res);
}
