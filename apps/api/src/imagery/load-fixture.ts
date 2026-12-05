import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadLocalEnv } from "../config.js";
import { ensureBucket, putObject } from "../storage/s3.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

loadLocalEnv();

const meta = JSON.parse(
  readFileSync(path.join(root, "db/seed/fixtures/rgbir-cog.json"), "utf8"),
) as {
  key: string;
};

await ensureBucket();
await putObject({
  storageKey: meta.key,
  body: readFileSync(path.join(root, "db/seed/fixtures/rgbir-cog.tif")),
  mime: "image/tiff",
});

console.log(`Uploaded ${meta.key}`);
