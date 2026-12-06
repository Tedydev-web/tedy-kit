const SERVER_ERRORS = new Set([500, 502, 503, 504]);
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
export const SECRET_SHAPE = /(?:(?<=\\[nrtbf"'])|\b)(?:eyJ[\w-]{10,}\.[\w.-]*|[A-Fa-f0-9]{32,}|(?:Basic|Bearer) [\w.~+/=-]{16,}|gh[pousr]_\w{20,}|figd_[\w-]{20,}|figur?_[\w-]{20,}|github_pat_\w{20,}|GOCSPX-[\w-]{20,}|1\/\/[\w-]{30,}|ya29\.[\w.-]{20,}|AIza[0-9A-Za-z_-]{30,}|hf_[A-Za-z0-9]{20,}|xapp-[\w-]{15,}|ctx7sk-[\w-]{15,}|AGE-SECRET-KEY-1[A-Z0-9]{40,}|LS0tLS1CRUdJTi[A-Za-z0-9+/=]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|sk-[\w-]{20,}|xox[abposr]-[\w-]{10,}|npm_[A-Za-z0-9]{30,}|glpat-[\w-]{20,})|(?<![A-Za-z0-9])[A-Fa-f0-9]{32,}|(?:(?<=\\[nrtbf"'])|\b)0x[A-Fa-f0-9]{64,}/g;
const URL_CREDENTIALS = /(\b[a-z][\w+.-]*:\/\/)(?:([^\s/:@\\]+:)[^\s/@\\]+|[^\s/:@\\]{16,})@/gi;
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

export function redact(text) {
  const str = String(text ?? "");
  if (str.length > MAX_REDACT_INPUT_CHARS) {
    return `[REDACTED_OVERSIZE_PAYLOAD:${str.length}B]`;
  }
  return str
    .replace(PRIVATE_KEY_BLOCK, "***")
    .replace(URL_CREDENTIALS, (_, scheme, userColon) => `${scheme}${userColon ?? ""}***@`)
    .replace(SECRET_ASSIGNMENT, "$1***")
    .replace(SECRET_SHAPE, "***");
}

function apiMessage(data, text) {
  return data?.message ?? data?.error?.message ?? data?.err ?? data?._embedded?.errors?.map((error) => error.message).join("; ") ?? text.slice(0, 200);
}

export const REQUEST_TIMEOUT_MS = 60_000;

export async function send(url, init, timeout = REQUEST_TIMEOUT_MS) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    return { response, text: await response.text() };
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error(`${init.method} ${new URL(url).pathname} timed out after ${timeout / 1000} s`);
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
