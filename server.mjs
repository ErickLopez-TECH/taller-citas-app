import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");
const PORT = Number(process.env.PORT ?? 8888);

// Carga .env.local sin depender de librerías externas
const envPath = path.join(__dirname, ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const clean = line.trim();
    if (!clean || clean.startsWith("#")) continue;
    const i = clean.indexOf("=");
    if (i === -1) continue;
    const k = clean.slice(0, i).trim();
    const v = clean.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}

// Polyfills mínimos para handl ers heredados de Deno / Netlify Edge
globalThis.Deno ??= {
  env: { get: (key) => process.env[key] },
};
globalThis.Netlify ??= {
  env: { get: (key) => process.env[key] },
};

// Rutas a los handlers reales en netlify/edge-functions/
const routes = {
  "/api/auth/login": "./netlify/edge-functions/auth.js",
  "/api/auth/register": "./netlify/edge-functions/auth.js",
  "/api/auth/logout": "./netlify/edge-functions/auth.js",
  "/api/auth/session": "./netlify/edge-functions/auth.js",
  "/api/auth/password": "./netlify/edge-functions/password.js",
  "/api/auth/google": "./netlify/edge-functions/auth.js",
  "/api/auth/me": "./netlify/edge-functions/auth.js",
  "/api/auth/terms": "./netlify/edge-functions/auth.js",
  "/api/citas": "./netlify/edge-functions/citas.js",
  "/api/clientes": "./netlify/edge-functions/clientes.js",
  "/api/disponibilidad": "./netlify/edge-functions/disponibilidad.js",
  "/api/ordenes": "./netlify/edge-functions/ordenes.js",
  "/api/reportes": "./netlify/edge-functions/reportes.js",
  "/api/otp/request": "./netlify/edge-functions/otp-request.js",
  "/api/otp/verify": "./netlify/edge-functions/otp-verify.js",
  "/api/taller-chat": "./netlify/edge-functions/taller-chat.js",
  // Alias de compatibilidad retroactiva
  "/taller-chat": "./netlify/edge-functions/taller-chat.js",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json; charset=utf-8",
};

const handlerCache = new Map();

async function getHandler(modulePath) {
  if (handlerCache.has(modulePath)) return handlerCache.get(modulePath);
  const fullPath = path.resolve(__dirname, modulePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`No existe el archivo de función: ${modulePath}`);
  }
  const mod = await import(pathToFileURL(fullPath).href);
  const fn = mod.default;
  if (typeof fn !== "function") {
    throw new Error(`El módulo ${modulePath} no exporta default function`);
  }
  handlerCache.set(modulePath, fn);
  return fn;
}

function serveStatic(pathname, res) {
  const decoded = decodeURIComponent(pathname || "/");
  const safeRel = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(DIST_DIR, safeRel === "/" ? "index.html" : safeRel);

  const resolvedDist = path.resolve(DIST_DIR);
  const resolvedFile = path.resolve(filePath);
  const rel = path.relative(resolvedDist, resolvedFile);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(resolvedFile) || fs.statSync(resolvedFile).isDirectory()) {
    const indexFile = path.join(resolvedDist, "index.html");
    if (!fs.existsSync(indexFile)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Build dist/ no encontrado");
      return;
    }
    filePath = indexFile;
  } else {
    filePath = resolvedFile;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const url = new URL(req.url ?? "/", `http://${host}`);

  if (url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, runtime: "node-docker", port: PORT }));
    return;
  }

  const modulePath = routes[url.pathname];
  if (modulePath) {
    try {
      const handler = await getHandler(modulePath);

      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body =
        req.method === "GET" || req.method === "HEAD"
          ? undefined
          : Buffer.concat(chunks);

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(", "));
        else if (v !== undefined) headers.set(k, String(v));
      }

      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body,
      });

      const context = {
        ip: req.socket.remoteAddress || "127.0.0.1",
        geo: {},
        cookies: {
          get: () => undefined,
          set: () => {},
          delete: () => {},
        },
        next: async () => new Response(null, { status: 404 }),
      };

      const webRes = await handler(webReq, context);
      res.statusCode = webRes.status;

      const setCookies =
        typeof webRes.headers.getSetCookie === "function"
          ? webRes.headers.getSetCookie()
          : [];

      webRes.headers.forEach((v, k) => {
        if (k.toLowerCase() === "set-cookie") return;
        res.setHeader(k, v);
      });

      if (setCookies.length > 0) {
        res.setHeader("Set-Cookie", setCookies);
      }

      if (!res.getHeader("Cache-Control")) {
        res.setHeader("Cache-Control", "no-store");
      }

      const resBuf = Buffer.from(await webRes.arrayBuffer());
      res.end(resBuf);
    } catch (err) {
      console.error(`[server.mjs] Error en ${url.pathname} (${modulePath}):`, err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      }
      res.end(JSON.stringify({ error: String(err?.message ?? err) }));
    }
    return;
  }

  serveStatic(url.pathname, res);
});

// Evita cortes prematuros en respuestas lentas 
server.requestTimeout = 120_000;
server.headersTimeout = 65_000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[taller-nexus] Escuchando en http://0.0.0.0:${PORT}`);
});