import { stripInvisibleAndControls } from "./unicode-safety.mjs";

const MAX_REDACT_INPUT_CHARS = 1_048_576;
const SECRET_ASSIGNMENT = /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|token|secret|password|authorization|(?:set-)?cookie)(?:\\?["'])?\s{0,8}[:=]\s{0,8}(?:\\?["'])?|--(?:api[_-]?key|access[_-]?token|token|secret|password)\s+(?:\\?["'])?)(?!process\.env\b|import\.meta\.env\b|os\.environ\b|env\[|(?:string|number|boolean|null|undefined)\b)((?:(?:Basic|Bearer)\s+)?[^\s"'\\&,;{}]{4,})/gi;
export const SECRET_SHAPE = /(?:(?<=\\[nrtbf"'])|\b)(?:eyJ[\w-]{10,2000}\.[\w.-]*|[A-Fa-f0-9]{32,}|(?:Basic|Bearer) [\w.~+/=-]{16,}|gh[pousr]_\w{20,}|figd_[\w-]{20,}|figur?_[\w-]{20,}|github_pat_\w{20,}|GOCSPX-[\w-]{20,}|1\/\/[\w-]{30,}|ya29\.[\w.-]{20,}|AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_-]{30,}|hf_[A-Za-z0-9]{20,}|xapp-[\w-]{15,}|ctx7sk-[\w-]{15,}|AGE-SECRET-KEY-1[A-Z0-9]{40,}|LS0tLS1CRUdJTi[A-Za-z0-9+/=]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|sk-[\w-]{20,}|(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{20,}|xox[abposr]-[\w-]{10,}|npm_[A-Za-z0-9]{30,}|glpat-[\w-]{20,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|pypi-[A-Za-z0-9_-]{20,}|dckr_pat_[A-Za-z0-9_-]{20,}|do[por]_v1_[a-f0-9]{64}|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{20,}|https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,}|[MN][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}|lin_api_[A-Za-z0-9]{30,}|pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_-]{20,}|pplx-[A-Za-z0-9]{32,}|sbp_[A-Fa-f0-9]{40})|(?<![A-Za-z0-9])[A-Fa-f0-9]{32,}|(?<!\d)\d{8,10}(?::|%3[Aa])AA[A-Za-z0-9_-]{33}|(?:(?<=\\[nrtbf"'])|\b)0x[A-Fa-f0-9]{64,}/g;
const COOKIE_HEADER = /((?:set-)?cookie(?:\\?["'])?\s{0,8}[:=]\s{0,8})(\[(?:[^\]]|\](?==))*|\\?(["'])(?:(?!\3|\\[rn])[^\r\n])*|(?:(?!\\[rn])[^\r\n])*)/gi;
const COOKIE_PAIR = /((?:^|[;,["'])\s{0,8}(?!(?:path|domain|expires|max-age|samesite|priority)=)[^\s=;,"'[]+=)("[^"\r\n]*"|[^\s;,"']{4,})/gi;
const NAMED_VALUE = /("name"\s{0,40}:\s{0,40}"([^"\\]{1,80})"\s{0,40},\s{0,40}"value"\s{0,40}:\s{0,40}")((?:[^"\\]|\\.){6,})/gi;
const NAMED_VALUE_LINES = /(\bname:[ \t]{0,8}["']?([\w.-]{1,80})["']?[ \t]{0,8}\r?\n[ \t]{0,40}value:[ \t]{0,8}["']?)([^\s"']{4,})/gi;
const SECRET_NAME = /(?:^|[_-])(?:authorization|api[_-]?key|token|secret|password|passwd|passphrase|session(?:[_-]?id)?|init[_-]?data)$/i;
const SHORT_SECRET_NAME = /(?:^|[_-])(?:pwd|pass)$/i;
const COOKIE_LIST = /("cookies"\s{0,40}:\s{0,40}\[)([^\]]+)/gi;
const AUTH_SCHEME = /(authorization(?:\\?["'])?\s{0,8}[:=]\s{0,8}(?:\\?["'])?)[a-z][\w-]{1,20}\s{1,8}(?=[^\s"'\\]*\d)([^\s"'\\]{8,})/gi;
const NAMED_KEY = /((?:(?:secret|private|auth)[_-]?(?:access[_-]?)?key|passphrase)(?:\\?["'])?\s{0,8}[:=]\s{0,8})(?!(?:string|number|boolean|null|undefined|true|false)(?![\w-]))("[^"\r\n]{4,}"|'[^'\r\n]{4,}'|[^\s"'\\&,;{}]{4,})/gi;
const NAMED_PASSWORD = /((?<![\p{L}\p{N}])(?!(?<![_-])PASS:\s{0,8}[^\s"'])(?:[Pp][Aa][Ss][Ss](?:[Ww][Dd])?|[Pp][Ww][Dd]|(?:[Ss][Ee][Cc][Rr][Ee][Tt]|[Pp][Rr][Ii][Vv][Aa][Tt][Ee]|[Aa][Uu][Tt][Hh]) [Kk][Ee][Yy]|[Mm][Ậậ][Tt] [Kk][Hh][Ẩẩ][Uu])(?:\\?["'])?\s{0,8}[:=]\s{0,8}(?:\\?["'])?)(?![\d.]+[A-Za-z]{0,3}(?![^\s"'\\&,;{}]))(?=[^\s"'\\&,;{}]*\d)(?=[^\s"'\\&,;{}]*[A-Za-z])([^\s"'\\&,;{}/][^\s"'\\&,;{}]{3,})/gu;
const CURL_USER = /(\bcurl\b[^\r\n]{0,400}?\s(?:-[a-zA-Z]*u|--user)[ =]?["']?[^\s:"']{1,80}:["']?)([^\s"']+)/g;
const PLAIN_VALUE = /^[(<[]?(?:none|missing|absent|required|invalid|expired|empty|set|unset|must|wrong|incorrect|valid|hidden|filled)[.)>\]!]*$/i;
const COIN = /^[a-z]{2,10}[.)\]!]*$/i;
const URL_CREDENTIALS = /([a-z][\w+.-]{0,30}:\/\/)(?:([^\s/:@\\]*:)[^\s/@\\]+|[^\s/:@\\]{16,})@/gi;
const PINNED_GITHUB_SHA = /(github\.com\/[\w.-]+\/[\w.-]+\/(?:blob|tree|commit)\/)[0-9a-f]{40}(?![0-9A-Fa-f])/g;
const SWEEP_RECEIPT_SHA = /^(sweep-receipt: sha256:)[0-9a-f]{16,64}(?=\s+\()/gm;
const LONG_HEX = /\b[A-Fa-f0-9]{32,}\b/g;
const TOKEN_SHAPE = new RegExp(SECRET_SHAPE.source);
const QUOTED_SECRET = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)["']?\s*[:=]\s*["'][^"'\s$<>{}]{8,}["']/i;
const HEX_SECRET_ASSIGN = /\b(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|signing[_-]?key|secret[_-]?key|leaked[_ -]?key|token[_-]?value|auth[_-]?token|token|secret|password)\b(?:\s*[:=]\s*|\s+)["']?[A-Fa-f0-9]{24,}\b/i;
const URL_PASSWORD = /[a-z][\w+.-]{0,30}:\/\/[^\s/:@$<{]+:[^\s/@$<{]{4,}@/i;
const KEY_MATERIAL = /-----(?:BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----|\bAKIA[0-9A-Z]{16}\b|\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/;

export const lineTokenShaped = (line) =>
  TOKEN_SHAPE.test(String(line ?? "").replace(PINNED_GITHUB_SHA, "$1").replace(SWEEP_RECEIPT_SHA, "$1").replace(LONG_HEX, "")) ||
  QUOTED_SECRET.test(line) ||
  KEY_MATERIAL.test(line);

export const secretShaped = (line) => {
  const raw = String(line ?? "");
  const hit = (candidate) => lineTokenShaped(candidate) || HEX_SECRET_ASSIGN.test(candidate) || URL_PASSWORD.test(candidate);
  if (hit(raw)) return true;
  const cleaned = stripInvisibleAndControls(raw);
  return cleaned !== raw && hit(cleaned);
};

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

function redactPass(str, learned, { keep = () => false, learn = () => true } = {}) {
  return redactPemLines(str)
    .replace(URL_CREDENTIALS, (_, scheme, userColon, offset, full) => {
      const hit = full.slice(offset, offset + _.length);
      const cred = userColon ? hit.slice(scheme.length + userColon.length, -1) : hit.slice(scheme.length, -1);
      learnSecret(learned, cred, 8);
      return `${scheme}${userColon ?? ""}***@`;
    })
    .replace(SECRET_ASSIGNMENT, (whole, prefix, secretVal) => {
      const raw = String(secretVal ?? "").replace(/^(?:Basic|Bearer)\s+/i, "").trim();
      if (keep(prefix, raw)) return whole;
      if (learn(raw)) learnSecret(learned, raw, 8);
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

const mixed = (value) => /\d/.test(value) && /[a-z]/i.test(value);
const namesSecret = (name, value) => SECRET_NAME.test(name) || (SHORT_SECRET_NAME.test(name) && mixed(value) && !value.startsWith("/"));
const plainValue = (name, value) => PLAIN_VALUE.test(value) || (/token\W*$/i.test(name) && COIN.test(value));

export function redactCited(text) {
  const learned = new Set();
  const hide = (value) => {
    if (PLAIN_VALUE.test(value)) return value;
    const secret = value.replace(/^[a-z][\w-]{1,20}\s+/i, "");
    if (mixed(secret)) learnSecret(learned, secret);
    return "***";
  };
  const hideQuoted = (value) => (/^["']/.test(value) ? value[0] + hide(value.slice(1, -1)) + value[0] : hide(value));
  const pairs = (value) => value.replace(COOKIE_PAIR, (_, name, secret) => name + hide(secret));
  const masked = text
    .replace(NAMED_VALUE, (whole, head, name, value) => (/cookie$/i.test(name) ? head + pairs(value) : namesSecret(name, value) ? head + hide(value) : whole))
    .replace(NAMED_VALUE_LINES, (whole, head, name, value) => (namesSecret(name, value) && !plainValue(name, value) && !/^[\d.]+$/.test(value) ? head + hide(value) : whole))
    .replace(COOKIE_LIST, (_, head, body) => head + body.replace(/("value"\s{0,40}:\s{0,40}")((?:[^"\\]|\\.)+)/gi, (_, before, value) => before + hide(value)))
    .replace(COOKIE_HEADER, (_, head, body) => head + pairs(body))
    .replace(AUTH_SCHEME, (_, head, value) => head + hide(value))
    .replace(NAMED_KEY, (_, head, value) => head + hideQuoted(value))
    .replace(NAMED_PASSWORD, (_, head, value) => head + hide(value))
    .replace(CURL_USER, (_, head, value) => head + hide(value));
  return redact(applyLearnedRedaction(masked, learned), { keep: plainValue, learn: mixed });
}

export function redact(text, rules) {
  const str = String(text ?? "");
  if (str.length > MAX_REDACT_INPUT_CHARS) {
    return `[REDACTED_OVERSIZE_PAYLOAD:${str.length}B]`;
  }
  const learned = new Set();
  const pass1 = redactPass(str, learned, rules);
  const cleaned = stripInvisibleAndControls(pass1);
  let out = pass1;
  if (cleaned !== pass1) {
    const cleanedPass = redactPass(cleaned, learned, rules);
    const cleanedRedacted = learned.size > 0 ? applyLearnedRedaction(cleanedPass, learned) : cleanedPass;
    if (cleanedRedacted !== cleaned) out = cleanedRedacted;
  }
  return learned.size > 0 ? applyLearnedRedaction(out, learned) : out;
}
