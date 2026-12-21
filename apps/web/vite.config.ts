import { createReadStream, cpSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const api = process.env.VITE_API_PROXY ?? "http://127.0.0.1:3001";

// Document loads for /jobs/:id share a path with the API. A reload must stay
// in the office app. Fetches do not send text/html.
const proxy = {
  target: api,
  changeOrigin: false,
  bypass(req: { headers: { accept?: string | string[] } }) {
    const accept = req.headers.accept;
    const header = Array.isArray(accept) ? accept.join(",") : (accept ?? "");
    if (header.includes("text/html")) {
      return "/index.html";
    }
  },
};

function pdfjsRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const local = path.join(here, "node_modules/pdfjs-dist");
  if (existsSync(local)) {
    return local;
  }
  return path.join(here, "../../node_modules/pdfjs-dist");
}

/** Serve bundled pdf.js cmaps and fonts. No CDN. ADR 0026. */
function pdfjsAssets(): Plugin {
  const root = pdfjsRoot();
  return {
    name: "pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
        const file = path.normalize(path.join(root, rel));
        if ((file !== root && !file.startsWith(root + path.sep)) || !existsSync(file)) {
          next();
          return;
        }
        res.setHeader("content-type", "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "dist/pdfjs");
      cpSync(path.join(root, "cmaps"), path.join(out, "cmaps"), { recursive: true });
      cpSync(path.join(root, "standard_fonts"), path.join(out, "standard_fonts"), {
        recursive: true,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  server: {
    port: 5173,
    fs: {
      allow: ["../.."],
    },
    proxy: {
      "/auth": proxy,
      "/me": proxy,
      "/workspaces": proxy,
      // The office app owns GET /invites/:token. Only the accept POST is the API.
      "/invites": {
        ...proxy,
        bypass(req: { method?: string }) {
          if (req.method === "GET") {
            return "/index.html";
          }
        },
      },
      "/members": proxy,
      "/roles": proxy,
      "/catalog-items": proxy,
      "/takeoff-items": proxy,
      "/cost-recipes": proxy,
      "/formula": proxy,
      "/clients": proxy,
      "/contacts": proxy,
      "/locations": proxy,
      "/jobs": proxy,
      "/estimates": proxy,
      "/proposals": proxy,
      "/public": proxy,
      "/webhooks": proxy,
      "/proposal-templates": proxy,
      "/line-items": proxy,
      "/takeoffs": proxy,
      "/sheets": proxy,
      "/viewports": proxy,
      "/schedule-drafts": proxy,
      "/measurements": proxy,
      "/detections": proxy,
      "/search": proxy,
      "/pipeline": proxy,
      "/imagery": proxy,
      "/admin": proxy,
      "/openapi.json": proxy,
      "/healthz": proxy,
    },
  },
});
