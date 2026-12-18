import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_MODEL = "local-tedy-fixture";
const SECRET_HEADER_RE = /(?:api[-_]?key|auth|bearer|cookie|credential|password|secret|session|token)/i;

function sanitizeHeaders(headers) {
  const clean = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    const lower = key.toLowerCase();
    if (SECRET_HEADER_RE.test(lower)) continue;
    clean[lower] = value;
  }
  return clean;
}

function estimateTokens(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? {});
  return Math.max(1, Math.ceil(text.length / 4));
}

function normalizeToolUses(toolUses, turnIndex) {
  if (!Array.isArray(toolUses)) return [];
  return toolUses.map((tool, idx) => ({
    type: "tool_use",
    id: String(tool?.id || `toolu_fixture_${turnIndex}_${idx}`),
    name: String(tool?.name || "unknown_tool"),
    input: tool?.input && typeof tool.input === "object" && !Array.isArray(tool.input) ? tool.input : {},
  }));
}

function buildMessagePayload(turn, reqBody, turnIndex, defaultModel) {
  const spec = turn && typeof turn === "object" ? turn : { text: "DONE" };
  const content = [];
  if (typeof spec.text === "string" && spec.text.length > 0) {
    content.push({ type: "text", text: spec.text });
  }
  const toolBlocks = normalizeToolUses(spec.toolUses, turnIndex);
  content.push(...toolBlocks);
  if (content.length === 0) {
    content.push({ type: "text", text: "" });
  }
  const inputTokens = Number.isFinite(spec.inputTokens) ? spec.inputTokens : estimateTokens(reqBody);
  const outputTokens = Number.isFinite(spec.outputTokens) ? spec.outputTokens : estimateTokens(content);
  const stopReason = spec.stopReason || (toolBlocks.length > 0 ? "tool_use" : "end_turn");
  return {
    id: String(spec.id || `msg_fixture_${turnIndex}`),
    type: "message",
    role: "assistant",
    model: String(spec.model || reqBody?.model || defaultModel),
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_creation_input_tokens: Number.isFinite(spec.cacheCreationTokens) ? spec.cacheCreationTokens : 0,
      cache_read_input_tokens: Number.isFinite(spec.cacheReadTokens) ? spec.cacheReadTokens : 0,
    },
  };
}

function writeSseEvent(res, eventName, payload) {
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function splitSafeUtf16(text) {
  if (text.length <= 1) return [text];
  let split = Math.floor(text.length / 2);
  const prevCode = text.charCodeAt(split - 1);
  if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
    if (split + 1 < text.length) split += 1;
    else if (split - 1 > 0) split -= 1;
    else return [text];
  }
  return [text.slice(0, split), text.slice(split)];
}

function streamAnthropicMessage(res, msg, extraHeaders = {}) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    ...extraHeaders,
  });
  writeSseEvent(res, "message_start", {
    type: "message_start",
    message: {
      ...msg,
      content: [],
      stop_reason: null,
      usage: { ...msg.usage, output_tokens: 0 },
    },
  });
  msg.content.forEach((block, index) => {
    if (block.type === "text") {
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "text", text: "" },
      });
      if (block.text.length > 0) {
        writeSseEvent(res, "content_block_delta", {
          type: "content_block_delta",
          index,
          delta: { type: "text_delta", text: block.text },
        });
      }
      writeSseEvent(res, "content_block_stop", { type: "content_block_stop", index });
    } else if (block.type === "tool_use") {
      writeSseEvent(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id: block.id, name: block.name, input: {} },
      });
      const json = JSON.stringify(block.input ?? {});
      const chunks = splitSafeUtf16(json);
      for (const partial of chunks) {
        writeSseEvent(res, "content_block_delta", {
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: partial },
        });
      }
      writeSseEvent(res, "content_block_stop", { type: "content_block_stop", index });
    }
  });
  writeSseEvent(res, "message_delta", {
    type: "message_delta",
    delta: { stop_reason: msg.stop_reason, stop_sequence: null },
    usage: { output_tokens: msg.usage.output_tokens },
  });
  writeSseEvent(res, "message_stop", { type: "message_stop" });
  res.end();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.pause();
      reject(err);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        fail(Object.assign(new Error("request body too large"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => fail(err));
  });
}

function writeJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...extraHeaders });
  res.end(`${JSON.stringify(payload)}\n`);
}

export async function startAnthropicModelFixture({ turns = [], onRequest = null, recordDir = "", model = DEFAULT_MODEL } = {}) {
  const incoming = [];
  const unexpectedProbes = [];
  let messageTurn = 0;
  if (recordDir) mkdirSync(recordDir, { recursive: true });

  const server = createServer(async (req, res) => {
    try {
      const method = String(req.method || "GET").toUpperCase();
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = urlObj.pathname;
      let body = {};
      try {
        body = method === "POST" || method === "PUT" ? await readJsonBody(req) : {};
      } catch (err) {
        const status = err?.statusCode || 400;
        writeJson(
          res,
          status,
          {
            type: "error",
            error: { type: status === 413 ? "request_too_large" : "invalid_request_error", message: err.message },
          },
          status === 413 ? { connection: "close" } : {},
        );
        if (status === 413) req.destroy();
        return;
      }

      const record = {
        index: incoming.length + 1,
        method,
        path: pathname,
        headers: sanitizeHeaders(req.headers),
        body,
      };
      incoming.push(record);
      if (recordDir) {
        writeFileSync(join(recordDir, `claude-incoming-${record.index}.json`), `${JSON.stringify(record, null, 2)}\n`, "utf8");
      }

      if (method === "POST" && pathname === "/v1/messages/count_tokens") {
        writeJson(res, 200, { input_tokens: estimateTokens(body) });
        return;
      }

      if (method === "POST" && pathname === "/v1/messages") {
        const idx = messageTurn;
        messageTurn += 1;
        const turnSpec =
          typeof onRequest === "function"
            ? await onRequest(record, idx)
            : turns[idx] ?? turns[turns.length - 1] ?? { text: "DONE" };
        if (turnSpec && Number.isInteger(turnSpec.status) && turnSpec.status >= 400) {
          writeJson(
            res,
            turnSpec.status,
            turnSpec.errorBody ?? {
              type: "error",
              error: { type: "api_error", message: String(turnSpec.errorMessage || `fixture HTTP ${turnSpec.status}`) },
            },
            turnSpec.headers ?? {},
          );
          return;
        }
        const msg = buildMessagePayload(turnSpec, body, idx, model);
        if (body?.stream === true) {
          streamAnthropicMessage(res, msg, turnSpec?.headers ?? {});
          return;
        }
        writeJson(res, 200, msg, turnSpec?.headers ?? {});
        return;
      }

      unexpectedProbes.push({ index: record.index, method, path: pathname });
      writeJson(res, 404, {
        type: "error",
        error: { type: "not_found_error", message: `unexpected route ${method} ${pathname}` },
      });
    } catch (err) {
      if (!res.headersSent) {
        writeJson(res, 500, {
          type: "error",
          error: { type: "api_error", message: err?.message || String(err) },
        });
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const close = () =>
    new Promise((resolve) => {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      server.close(() => resolve());
    });

  return {
    host: "127.0.0.1",
    port,
    url: `http://127.0.0.1:${port}`,
    incoming,
    unexpectedProbes,
    close,
  };
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.pause();
      reject(err);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        fail(Object.assign(new Error("request body too large"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => fail(err));
  });
}

export async function startStrictHttpStub(routes = []) {
  const routeList = Array.isArray(routes) ? routes : [];
  const requests = [];
  const unmatchedRequests = [];

  const server = createServer(async (req, res) => {
    try {
      const method = String(req.method || "GET").toUpperCase();
      const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = parsedUrl.pathname;
      let rawBody = "";
      try {
        rawBody = await readRawBody(req);
      } catch (err) {
        const status = err?.statusCode || 400;
        writeJson(
          res,
          status,
          { error: status === 413 ? "request_too_large" : "invalid_request_error", message: err?.message || String(err) },
          { connection: "close" },
        );
        if (status === 413) req.destroy();
        return;
      }
      let body = null;
      if (rawBody.trim()) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody;
        }
      }
      const record = {
        index: requests.length,
        method,
        url: req.url || "/",
        pathname,
        query: Object.fromEntries(parsedUrl.searchParams.entries()),
        headers: sanitizeHeaders(req.headers),
        body,
      };
      requests.push(record);
      const matched = routeList.find((r) => {
        if (!r || typeof r !== "object") return false;
        const mOk = !r.method || String(r.method).toUpperCase() === method;
        if (!mOk) return false;
        const hasPath = r.path instanceof RegExp || typeof r.path === "string";
        if (hasPath) {
          const pOk = r.path instanceof RegExp ? r.path.test(pathname) : r.path === pathname;
          if (!pOk) return false;
        }
        if (typeof r.match === "function") return Boolean(r.match(record));
        return hasPath;
      });
      if (!matched) {
        unmatchedRequests.push({ index: record.index, method, url: record.url, pathname });
        writeJson(res, 400, { error: "unmatched_stub_request", method, url: record.url }, { connection: "close" });
        return;
      }
      if (typeof matched.handle === "function") {
        await matched.handle(req, res, record);
        return;
      }
      const status = Number.isInteger(matched.status) ? matched.status : 200;
      const extraHeaders = { connection: "close", ...(matched.headers ?? {}) };
      if (status === 204) {
        res.writeHead(204, extraHeaders);
        res.end();
        return;
      }
      if (typeof matched.text === "string") {
        const buf = Buffer.from(matched.text, "utf8");
        res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": String(buf.length), ...extraHeaders });
        res.end(buf);
        return;
      }
      const jsonPayload = Object.prototype.hasOwnProperty.call(matched, "json") ? matched.json : { ok: true };
      writeJson(res, status, jsonPayload, extraHeaders);
    } catch (err) {
      if (!res.headersSent) {
        writeJson(res, 500, { error: "stub_internal_error", message: err?.message || String(err) }, { connection: "close" });
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const close = () =>
    new Promise((resolve) => {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      server.close(() => resolve());
    });

  return {
    host: "127.0.0.1",
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    unmatchedRequests,
    close,
  };
}
