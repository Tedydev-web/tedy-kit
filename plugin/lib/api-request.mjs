import { setDefaultResultOrder } from "node:dns";
import { stripInvisibleAndControls } from "./unicode-safety.mjs";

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
const MAX_REDACT_INPUT_CHARS = 1_048_576;
const QUOTA = /quota exceeded|rateLimitExceeded|userRateLimitExceeded/i;

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const SECRET_ASSIGNMENT = /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|authorization|(?:set-)?cookie)(?:\\?["'])?\s{0,8}[:=]\s{0,8}(?:\\?["'])?|--(?:api[_-]?key|access[_-]?token|token|secret|password)\s+(?:\\?["'])?)(?!process\.env\b|import\.meta\.env\b|os\.environ\b|env\[|(?:string|number|boolean|null|undefined)\b)((?:(?:Basic|Bearer)\s+)?[^\s"'\\&,;{}]{4,})/gi;
export const SECRET_SHAPE = /(?:(?<=\\[nrtbf"'])|\b)(?:eyJ[\w-]{10,}\.[\w.-]*|[A-Fa-f0-9]{32,}|(?:Basic|Bearer) [\w.~+/=-]{16,}|gh[pousr]_\w{20,}|figd_[\w-]{20,}|figur?_[\w-]{20,}|github_pat_\w{20,}|GOCSPX-[\w-]{20,}|1\/\/[\w-]{30,}|ya29\.[\w.-]{20,}|AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_-]{30,}|hf_[A-Za-z0-9]{20,}|xapp-[\w-]{15,}|ctx7sk-[\w-]{15,}|AGE-SECRET-KEY-1[A-Z0-9]{40,}|LS0tLS1CRUdJTi[A-Za-z0-9+/=]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|sk-[\w-]{20,}|(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{20,}|xox[abposr]-[\w-]{10,}|npm_[A-Za-z0-9]{30,}|glpat-[\w-]{20,}|\d{8,10}:AA[A-Za-z0-9_-]{33}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|pypi-[A-Za-z0-9_-]{20,}|dckr_pat_[A-Za-z0-9_-]{20,}|do[por]_v1_[a-f0-9]{64}|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{20,}|https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,}|[MN][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}|lin_api_[A-Za-z0-9]{30,}|pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_-]{20,}|pplx-[A-Za-z0-9]{32,}|sbp_[A-Fa-f0-9]{40})|(?<![A-Za-z0-9])[A-Fa-f0-9]{32,}|(?:(?<=\\[nrtbf"'])|\b)0x[A-Fa-f0-9]{64,}/g;
const URL_CREDENTIALS = /(\b[a-z][\w+.-]*:\/\/)(?:([^\s/:@\\]+:)[^\s/@\\]+|[^\s/:@\\]{16,})@/gi;
const PEM_BEGIN_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_END_RE = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_HEADER_RE = /^\s*(?:Proc-Type:\s*\S+|DEK-Info:\s*\S+)\s*$/;
const PEM_BODY_RE = /^\s*[A-Za-z0-9+/=_-]{24,}\s*$/;
const PEM_SHORT_B64_RE = /^\s*[A-Za-z0-9+/=_-]{1,23}\s*$/;
const PEM_SHORT_PADDED_RE = /^\s*[A-Za-z0-9+/_-]{1,22}={1,2}\s*$/;
const PEM_MAX_LOOKAHEAD = 200;

function isPemShortTail(out, idx) {
  const line = out[idx];
  if (typeof line !== "string" || !PEM_SHORT_B64_RE.test(line)) return false;
  if (PEM_SHORT_PADDED_RE.test(line) || line.trim().length >= 8) return true;
  for (let prev = idx - 1; prev >= 0; prev -= 1) {
    if (typeof out[prev] !== "string") return false;
    if (out[prev].trim() === "") continue;
    return PEM_BODY_RE.test(out[prev]) || PEM_HEADER_RE.test(out[prev]);
  }
  return false;
}

function redactPemLines(str) {
  if (!PEM_BEGIN_RE.test(str) && !PEM_END_RE.test(str)) return str;
  const lines = str.split(/\r?\n/);
  const out = [...lines];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const beginMatch = PEM_BEGIN_RE.exec(line);
    if (beginMatch) {
      const prefix = line.slice(0, beginMatch.index);
      const afterBegin = line.slice(beginMatch.index + beginMatch[0].length);
      const sameLineEnd = PEM_END_RE.exec(afterBegin);
      if (sameLineEnd) {
        const tail = afterBegin.slice(sameLineEnd.index + sameLineEnd[0].length);
        out[i] = `${prefix}***${tail}`;
        i += 1;
        continue;
      }
      out[i] = `${prefix}***`;
      let endIdx = -1;
      const limit = Math.min(lines.length, i + 1 + PEM_MAX_LOOKAHEAD);
      for (let scan = i + 1; scan < limit; scan += 1) {
        if (PEM_END_RE.test(lines[scan])) {
          endIdx = scan;
          break;
        }
        if (lines[scan].trim() !== "" && !PEM_HEADER_RE.test(lines[scan]) && !PEM_BODY_RE.test(lines[scan]) && !PEM_SHORT_B64_RE.test(lines[scan])) {
          break;
        }
      }
      if (endIdx !== -1) {
        for (let k = i + 1; k < endIdx; k += 1) out[k] = null;
        const endMatch = PEM_END_RE.exec(lines[endIdx]);
        const tail = lines[endIdx].slice(endMatch.index + endMatch[0].length);
        out[endIdx] = tail ? `***${tail}` : null;
        i = endIdx + 1;
        continue;
      }
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (nextLine.trim() === "" || PEM_HEADER_RE.test(nextLine) || PEM_BODY_RE.test(nextLine)) {
          out[j] = null;
          j += 1;
        } else {
          break;
        }
      }
      if (j < lines.length && PEM_SHORT_PADDED_RE.test(lines[j])) {
        out[j] = null;
        j += 1;
      }
      i = j;
      continue;
    }
    const endMatch = PEM_END_RE.exec(line);
    if (endMatch) {
      const tail = line.slice(endMatch.index + endMatch[0].length);
      out[i] = `***${tail}`;
      let back = i - 1;
      while (back >= 0 && typeof out[back] === "string" && out[back].trim() === "") {
        out[back] = null;
        back -= 1;
      }
      if (back >= 0 && isPemShortTail(out, back)) {
        out[back] = null;
        back -= 1;
      }
      while (back >= 0 && typeof out[back] === "string" && (out[back].trim() === "" || PEM_HEADER_RE.test(out[back]) || PEM_BODY_RE.test(out[back]))) {
        out[back] = null;
        back -= 1;
      }
    }
    i += 1;
  }
  return out.filter((entry) => entry !== null).join("\n");
}

function learnSecret(learned, raw, minLen = 8) {
  const val = String(raw ?? "").trim();
  if (val.length >= minLen && val !== "***" && !/^\*+$/.test(val)) learned.add(val);
  const clean = stripInvisibleAndControls(val).trim();
  if (clean !== val && clean.length >= minLen && clean !== "***" && !/^\*+$/.test(clean)) learned.add(clean);
}

function redactPass(str, learned) {
  return redactPemLines(str)
    .replace(URL_CREDENTIALS, (_, scheme, userColon, offset, full) => {
      const hit = full.slice(offset, offset + _.length);
      const cred = userColon ? hit.slice(scheme.length + userColon.length, -1) : hit.slice(scheme.length, -1);
      learnSecret(learned, cred, 8);
      return `${scheme}${userColon ?? ""}***@`;
    })
    .replace(SECRET_ASSIGNMENT, (_, prefix, secretVal) => {
      const raw = String(secretVal ?? "").replace(/^(?:Basic|Bearer)\s+/i, "").trim();
      learnSecret(learned, raw, 8);
      return `${prefix}***`;
    })
    .replace(SECRET_SHAPE, (match) => {
      const raw = match.replace(/^(?:Basic|Bearer)\s+/i, "").trim();
      learnSecret(learned, raw, 12);
      return "***";
    });
}

function applyLearnedRedaction(text, learned) {
  let out = text;
  for (const token of learned) {
    if (token.length >= 8 && out.includes(token)) {
      out = out.split(token).join("***");
    }
  }
  return out;
}

export function redact(text) {
  const str = String(text ?? "");
  if (str.length > MAX_REDACT_INPUT_CHARS) {
    return `[REDACTED_OVERSIZE_PAYLOAD:${str.length}B]`;
  }
  const learned = new Set();
  const pass1 = redactPass(str, learned);
  const cleaned = stripInvisibleAndControls(pass1);
  let out = pass1;
  if (cleaned !== pass1) {
    const cleanedPass = redactPass(cleaned, learned);
    const cleanedRedacted = learned.size > 0 ? applyLearnedRedaction(cleanedPass, learned) : cleanedPass;
    if (cleanedRedacted !== cleaned) out = cleanedRedacted;
  }
  return learned.size > 0 ? applyLearnedRedaction(out, learned) : out;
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
  let currentInit = { ...init, redirect: "manual", signal };
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(currentUrl.toString(), currentInit);
      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        return { response, text: await response.text() };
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
    const { response, text } = await send(url, { method, headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }, timeout);
    const data = text ? parse(text) : null;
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
    return as === "text" ? text : data;
  }
}
