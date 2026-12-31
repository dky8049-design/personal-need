const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { database, getSession } = require("./lib/server");
const { loadUserState, saveUserState } = require("./lib/tracker-state");
const { validState } = require("./api/state");
const sessionHandler = require("./api/session");
const passwordHandler = require("./api/password");
const verifyEmailHandler = require("./api/verify-email");

const root = __dirname;
const maxBodyBytes = 4 * 1024 * 1024;
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function jsonResponse(response, status, value) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      const error = new Error("Request body exceeds the 4 MB limit.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

function createLocalServer({ getDatabase = database } = {}) {
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", "http://localhost");
      if (url.pathname === "/api/session") {
        if (!["GET", "POST", "DELETE"].includes(request.method)) {
          jsonResponse(response, 405, { error: "Method not allowed." });
          return;
        }
        const body = request.method === "POST" ? await readJsonBody(request) : undefined;
        await sessionHandler({ method: request.method, headers: request.headers, body, socket: request.socket }, response);
        return;
      }

      if (url.pathname === "/api/password" || url.pathname === "/api/verify-email") {
        const handler = url.pathname === "/api/password" ? passwordHandler : verifyEmailHandler;
        const body = request.method === "PUT" || request.method === "POST"
          ? await readJsonBody(request)
          : undefined;
        await handler({ method: request.method, headers: request.headers, body }, response);
        return;
      }

      if (url.pathname === "/api/state") {
        if (request.method !== "GET" && request.method !== "PUT") {
          jsonResponse(response, 405, { error: "Method not allowed." });
          return;
        }
        const user = getSession({ headers: request.headers });
        if (!user) {
          jsonResponse(response, 401, { error: "Sign in with Google to continue." });
          return;
        }
        if (request.method === "GET") {
          const db = await getDatabase();
          jsonResponse(response, 200, { state: await loadUserState(db, user.id) });
          return;
        }
        if (request.method === "PUT") {
          const origin = request.headers.origin;
          const host = request.headers.host;
          const address = server.address();
          const expectedPort = address && typeof address === "object" ? String(address.port) : "";
          let originUrl;
          try {
            originUrl = new URL(origin);
          } catch {
            jsonResponse(response, 403, { error: "Local state writes require a same-origin request." });
            return;
          }
          if (origin !== `http://${host}` ||
              !["127.0.0.1", "localhost"].includes(originUrl.hostname) ||
              originUrl.port !== expectedPort) {
            jsonResponse(response, 403, { error: "Local state writes require a same-origin request." });
            return;
          }
          const value = await readJsonBody(request);
          if (!validState(value)) {
            jsonResponse(response, 400, { error: "The saved tracker data is invalid or too large." });
            return;
          }
          await saveUserState(await getDatabase(), user.id, value, value.replaceAll === true);
          jsonResponse(response, 200, { ok: true });
          return;
        }
        jsonResponse(response, 405, { error: "Method not allowed." });
        return;
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        jsonResponse(response, 405, { error: "Method not allowed." });
        return;
      }
      const requestedPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      const filePath = path.resolve(root, `.${requestedPath}`);
      if (!filePath.startsWith(`${root}${path.sep}`)) {
        jsonResponse(response, 404, { error: "Not found." });
        return;
      }
      let contents;
      try {
        contents = await fs.readFile(filePath);
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "EISDIR") {
          jsonResponse(response, 404, { error: "Not found." });
          return;
        }
        throw error;
      }
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
      if (status >= 500) console.error("Local sādhana server request failed.", error);
      jsonResponse(response, status, { error: status >= 500 ? "Local server error." : error.message });
    }
  });
  return server;
}

if (require.main === module) {
  if (!process.env.MONGODB_URI && !process.env.MONGO_URI) {
    process.env.MONGODB_URI = "mongodb://localhost:27017/iskcon_local";
  }
  const port = Number(process.env.PORT || 8767);
  const server = createLocalServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Sādhana tracker is running at http://127.0.0.1:${port}`);
    const uriDatabase = new URL(process.env.MONGODB_URI || process.env.MONGO_URI).pathname.slice(1);
    console.log(`MongoDB database: ${process.env.MONGODB_DB || decodeURIComponent(uriDatabase) || "sadhana"}`);
    console.log("Press Ctrl+C to stop.");
  });
}

module.exports = { createLocalServer };
