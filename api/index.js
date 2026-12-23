import { getDb } from "./_lib/db.js";
import { handleApiRequest } from "./_lib/router.js";

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function resolveApiPathAndQuery(req) {
  const url = new URL(req.url || "/api/health", "http://localhost");
  const rewritePath = req.query?.__path ?? url.searchParams.get("__path");
  let apiPath = url.pathname || "/";
  if (rewritePath !== undefined && rewritePath !== null && String(rewritePath) !== "") {
    const clean = Array.isArray(rewritePath) ? rewritePath.join("/") : String(rewritePath);
    apiPath = `/api/${clean.replace(/^\/+/, "")}`;
    url.searchParams.delete("__path");
  }
  const search = url.searchParams.toString();
  return { apiPath, search: search ? `?${search}` : "" };
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    const str = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
    return str.trim() ? JSON.parse(str) : {};
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

async function proxyToJavaBackend(req, res, backendBase, apiPath, search) {
  const targetUrl = `${backendBase.replace(/\/+$/, "")}${apiPath}${search}`;
  const reqHost = req.headers?.host || "";
  if (reqHost && new URL(targetUrl).host === reqHost) {
    throw new Error("RAHATRELAY_BACKEND_URL points to this same Vercel host; refusing proxy loop.");
  }
  const headers = { Accept: "application/json" };
  if (req.headers?.authorization) headers.Authorization = req.headers.authorization;
  if (req.headers?.["content-type"]) headers["Content-Type"] = req.headers["content-type"];

  const method = String(req.method || "GET").toUpperCase();
  let body;
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const parsed = await readJsonBody(req);
    body = JSON.stringify(parsed);
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/json";
  }

  const upstream = await fetch(targetUrl, { method, headers, body });
  const text = await upstream.text();
  res.statusCode = upstream.status;
  res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
  res.end(text);
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (String(req.method || "").toUpperCase() === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const { apiPath, search } = resolveApiPathAndQuery(req);
    const backendUrl = process.env.RAHATRELAY_BACKEND_URL || process.env.BACKEND_URL || "";
    if (backendUrl.trim()) {
      await proxyToJavaBackend(req, res, backendUrl.trim(), apiPath, search);
      return;
    }

    const db = await getDb();
    let body = {};
    if (!["GET", "HEAD", "OPTIONS"].includes(String(req.method || "GET").toUpperCase())) {
      try {
        body = await readJsonBody(req);
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: false, error: "Invalid JSON body." }));
        return;
      }
    }

    const result = await handleApiRequest({
      db,
      method: req.method,
      path: apiPath,
      search,
      headers: req.headers,
      body
    });

    res.statusCode = result.status;
    if (result.status === 204 || result.body === null) {
      res.end();
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result.body));
  } catch (err) {
    console.error("RahatRelay serverless handler error:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        ok: false,
        error: err?.message || "Database or server error."
      })
    );
  }
}
