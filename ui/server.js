const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const port = Number(process.env.PORT || 8080);
const agentUrl = (process.env.DEBUG_AGENT_URL || "").replace(/\/+$/, "");
const apiToken = process.env.DEBUG_API_TOKEN || "";
const publicDir = __dirname;

const sendJson = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
};

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > 1_000_000) {
      reject(new Error("Request is too large"));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  req.on("error", reject);
});

const proxy = async (pathname, options = {}) => {
  if (!agentUrl) throw new Error("DEBUG_AGENT_URL is not configured");
  const response = await fetch(`${agentUrl}${pathname}`, {
    ...options,
    signal: AbortSignal.timeout(130_000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: "The debug agent returned a non-JSON response" };
  }
  return { status: response.status, body };
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/health") {
    if (!agentUrl) return sendJson(res, 503, { status: "offline", error: "DEBUG_AGENT_URL is not configured" });
    try {
      const result = await proxy("/health");
      return sendJson(res, result.status, result.body);
    } catch (error) {
      return sendJson(res, 503, { status: "offline", error: error.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/diagnose") {
    if (!apiToken) return sendJson(res, 503, { error: "DEBUG_API_TOKEN is not configured" });
    try {
      const body = JSON.parse(await readBody(req));
      if (!/^[^/\s]+\/[^/\s]+$/.test(body.repo || "") || !Number.isInteger(body.run_id)) {
        return sendJson(res, 400, { error: "Enter an owner/repository and a numeric run ID" });
      }
      const result = await proxy("/api/diagnose", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({ repo: body.repo, run_id: body.run_id }),
      });
      return sendJson(res, result.status, result.body);
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method !== "GET") return sendJson(res, 404, { error: "Not found" });

  const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.resolve(publicDir, relative);
  if (!file.startsWith(`${publicDir}${path.sep}`)) return sendJson(res, 403, { error: "Forbidden" });

  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
  };
  fs.readFile(file, (error, data) => {
    if (error) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, {
      "content-type": types[path.extname(file)] || "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:",
    });
    res.end(data);
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`CI Debug Agent UI listening on port ${port}`);
});
