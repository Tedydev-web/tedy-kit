import { setDefaultResultOrder } from "node:dns";
import { SECRET_SHAPE, redact } from "./secret-redact.mjs";

export { SECRET_SHAPE, redact };

const DNS_RESULT_ORDER_OPT = /(?:^|\s)["']?--dns-result-order["']?(?:=|\s|$)/;
const DNS_RESULT_ORDER_ARG = /^--dns-result-order(?:=|$)/;

export function ensureIpv4FirstDns(env = process.env, execArgv = process.execArgv) {
  const nodeOpts = String(env?.NODE_OPTIONS ?? "");
  if (DNS_RESULT_ORDER_OPT.test(nodeOpts) || (Array.isArray(execArgv) && execArgv.some((arg) => DNS_RESULT_ORDER_ARG.test(String(arg))))) {
    return false;
  }
  if (typeof setDefaultResultOrder !== "function") return false;
  setDefaultResultOrder("ipv4first");
  return true;
}

ensureIpv4FirstDns();

const SERVER_ERRORS = new Set([500, 502, 503, 504]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_REDIRECT_HEADERS = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "x-figma-token",
  "x-api-key",
  "x-auth-token",
  "api-key",
]);
const MAX_REDIRECTS = 5;
const MAX_RETRY_AFTER_S = 60;
const QUOTA = /quota exceeded|rateLimitExceeded|userRateLimitExceeded/i;

function parseJsonStrict(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

function apiMessage(data, text) {
  return data?.message ?? data?.error?.message ?? data?.err ?? data?._embedded?.errors?.map((error) => error.message).join("; ") ?? text.slice(0, 200);
}

export const REQUEST_TIMEOUT_MS = 60_000;

function stripSensitiveHeaders(headers) {
  const out = {};
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers ?? {});
  for (const [key, value] of entries) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(key.toLowerCase())) out[key] = value;
  }
  return out;
}

function dropContentHeaders(headers) {
  const out = {};
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers ?? {});
  for (const [key, value] of entries) {
    const low = key.toLowerCase();
    if (low !== "content-type" && low !== "content-length") out[key] = value;
  }
  return out;
}

export async function send(url, init = {}, timeout = REQUEST_TIMEOUT_MS) {
  const signal = AbortSignal.timeout(timeout);
  let currentUrl = new URL(url);
  let crossedOrigin = false;
  let currentInit = { ...init, redirect: "manual", signal };
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(currentUrl.toString(), currentInit);
      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        return {
          response,
          text: await response.text(),
          redirected: hop > 0,
          finalUrl: currentUrl.toString(),
          crossOriginRedirect: crossedOrigin,
        };
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error(`${currentInit.method ?? "GET"} ${currentUrl.pathname} exceeded ${MAX_REDIRECTS} redirects`);
      }
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol !== "https:" && nextUrl.protocol !== "http:") {
        throw new Error(`refused redirect to unsupported protocol ${nextUrl.protocol}`);
      }
      if (currentUrl.protocol === "https:" && nextUrl.protocol === "http:") {
        throw new Error(`refused insecure HTTPS->HTTP redirect from ${currentUrl.origin}`);
      }
      let nextHeaders = currentInit.headers ?? {};
      if (nextUrl.origin !== currentUrl.origin) {
        crossedOrigin = true;
        nextHeaders = stripSensitiveHeaders(nextHeaders);
      }
      let nextMethod = currentInit.method ?? "GET";
      let nextBody = currentInit.body;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && nextMethod.toUpperCase() === "POST")) {
        nextMethod = "GET";
        nextBody = undefined;
        nextHeaders = dropContentHeaders(nextHeaders);
      }
      currentUrl = nextUrl;
      currentInit = { ...currentInit, method: nextMethod, headers: nextHeaders, body: nextBody };
    }
    throw new Error(`redirect loop on ${currentUrl.pathname}`);
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error(`${currentInit.method ?? "GET"} ${currentUrl.pathname} timed out after ${timeout / 1000} s`);
    throw error;
  }
}

export async function requestJson(url, { method = "GET", headers = {}, body, as = "json", retries = 3, retry429 = true, timeout = REQUEST_TIMEOUT_MS, wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000)) } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const { response, text, finalUrl, crossOriginRedirect } = await send(url, { method, headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }, timeout);
    const parsed = text ? parseJsonStrict(text) : { ok: true, value: null };
    const data = parsed.value;
    const quota = response.status === 403 && QUOTA.test(apiMessage(data, text) + JSON.stringify(data?.error?.errors ?? []));
    const retryAfter = Number(response.headers.get("retry-after")) || null;
    if (((response.status === 429 && retry429) || quota || (method === "GET" && SERVER_ERRORS.has(response.status))) && attempt < retries) {
      if (retryAfter > MAX_RETRY_AFTER_S) throw Object.assign(new Error(`${method} ${new URL(url).pathname} returned HTTP ${response.status} and asks to wait ${retryAfter} s, longer than ${MAX_RETRY_AFTER_S} s; nothing more was sent`), { status: response.status, quota, retryAfter });
      await wait(retryAfter || (quota ? 15 * (attempt + 1) : 2 ** (attempt + 1)));
      continue;
    }
    if (!response.ok) {
      const limit = response.headers.get("x-figma-rate-limit-type");
      throw Object.assign(new Error(`${method} ${new URL(url).pathname} returned HTTP ${response.status}: ${redact(apiMessage(data, text))}${limit ? ` (rate limit type ${limit})` : ""}`), { status: response.status, quota, retryAfter });
    }
    const contentType = response.headers.get("content-type") ?? "";
    const emptyNon204 = !text.trim() && response.status !== 204;
    if (as === "json" && crossOriginRedirect && (!parsed.ok || emptyNon204 || /^\s*text\/html\b/i.test(contentType))) {
      const targetOrigin = finalUrl ? new URL(finalUrl).origin : "another origin";
      throw Object.assign(
        new Error(`${method} ${new URL(url).pathname} redirected cross-origin to ${targetOrigin} and returned non-JSON HTTP ${response.status} (possible SSO login page)`),
        { status: response.status, crossOriginRedirect: true, finalUrl },
      );
    }
    return as === "text" ? text : data;
  }
}
