#!/usr/bin/env node
/**
 * Zero-dependency local dev server for Gali Guessr 2047.
 * Serves static frontend files AND runs the exact same Cloudflare Worker logic locally
 * (backed by `.local-data/` for KV state + R2 images).
 *
 * Usage:
 *   FAL_KEY="your_key" node dev_server.mjs
 *   # Optional: GOOGLE_MAPS_API_KEY="your_key" PORT=4173 node dev_server.mjs
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "./worker/src/index.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, ".local-data");
const IMG_DIR = path.join(DATA_DIR, "images");
const KV_FILE = path.join(DATA_DIR, "kv.json");

fs.mkdirSync(IMG_DIR, { recursive: true });
if (!fs.existsSync(KV_FILE)) fs.writeFileSync(KV_FILE, "{}");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function readKV() {
  try {
    return JSON.parse(fs.readFileSync(KV_FILE, "utf8"));
  } catch {
    return {};
  }
}

const localEnv = {
  MODEL_ID: process.env.MODEL_ID || "fal-ai/nano-banana-pro/edit",
  COST_PER_IMAGE_CENTS: process.env.COST_PER_IMAGE_CENTS || "15",
  BUDGET_CAP_CENTS: process.env.BUDGET_CAP_CENTS || "8000",
  DAILY_IP_LIMIT: process.env.DAILY_IP_LIMIT || "20",
  ALLOWED_ORIGIN: "*",
  FAL_KEY: process.env.FAL_KEY || "",
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY || "",
  STATE: {
    async get(key, opts) {
      const store = readKV();
      const val = store[key] ?? null;
      if (val === null) return null;
      return opts?.type === "json" ? JSON.parse(val) : String(val);
    },
    async put(key, value) {
      const store = readKV();
      store[key] = String(value);
      fs.writeFileSync(KV_FILE, JSON.stringify(store, null, 2));
    },
  },
  IMAGES: {
    async put(key, bytes, opts) {
      const p = path.join(IMG_DIR, path.basename(key));
      fs.writeFileSync(p, Buffer.from(bytes));
      fs.writeFileSync(`${p}.meta.json`, JSON.stringify(opts?.httpMetadata || {}));
    },
    async get(key) {
      const p = path.join(IMG_DIR, path.basename(key));
      if (!fs.existsSync(p)) return null;
      const body = fs.readFileSync(p);
      const meta = fs.existsSync(`${p}.meta.json`)
        ? JSON.parse(fs.readFileSync(`${p}.meta.json`, "utf8"))
        : {};
      return {
        body,
        writeHttpMetadata(headers) {
          if (meta.contentType) headers.set("Content-Type", meta.contentType);
        },
      };
    },
  },
};

const PORT = Number(process.env.PORT || 4173);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  // Route /api/* through the exact Cloudflare Worker handler
  if (url.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const webReq = new Request(url.toString(), {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
    });
    const webRes = await worker.fetch(webReq, localEnv);
    res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
    return;
  }

  // Static files
  let rel = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const full = path.resolve(ROOT, "." + rel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(full).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Gali Guessr 2047 running at http://127.0.0.1:${PORT}`);
  console.log(`  FAL_KEY: ${localEnv.FAL_KEY ? "set" : "not set (curated game works; set FAL_KEY for live generation)"}`);
  console.log(`  GOOGLE_MAPS_API_KEY: ${localEnv.GOOGLE_MAPS_API_KEY ? "set" : "not set (photo upload fallback active)"}`);
});
