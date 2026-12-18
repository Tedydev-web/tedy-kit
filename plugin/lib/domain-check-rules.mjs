import { maskStringsAndComments, stripCommentsKeepStrings } from "./comment-scan.mjs";
import { fingerprintFinding } from "./domain-context.mjs";

const HASH_COMMENT_FILE_RE = /(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|\.npmrc|\.env(?:\.[^/]+)?)$|\.(?:py|ya?ml|sh|bash|zsh|toml|ini|conf)$/i;
const C_STYLE_COMMENT_FILE_RE = /\.(?:[cm]?[jt]sx?|jsonc?|go|rs|java|kt|swift|sol|c|cc|cpp|h|hpp|css|scss|less)$/i;

const NEXT_MIDDLEWARE_BYPASS = /\bx-middleware-subrequest\b/i;
const NEXT_MIDDLEWARE_DEFENSIVE = /\b(?:delete|removeHeader|unset)\s*\(\s*['"]x-middleware-subrequest['"]|\bdelete\s+[^\n]*\[['"]x-middleware-subrequest['"]\]/i;
const JWT_ALG_NONE_ARRAY = /\balgorithms\s*:\s*\[[^\]]*['"]none['"]/i;
const JWT_ALG_NONE_SINGLE = /\balg(?:orithm)?\s*:\s*['"]none['"]/i;
const JWT_CONTEXT_HINT = /\b(?:jwt|jsonwebtoken|jose|jws|jwk|bearer|token|auth)\b/i;
const JWT_DECODE_AUTH = /\bjwt\.decode\s*\(/;
const JWT_AUTH_HINT = /\b(?:auth|user|role|admin|session|permission|guard|verify|token|tenant|owner)\b/i;
const TMA_POSTMESSAGE_WILDCARD = /\.postMessage\s*\([^\n]*,\s*(?:['"]\*['"]\s*(?:,|\))|\{[^\n]*\btargetOrigin\s*:\s*['"]\*['"])/;
const TMA_INITDATA_UNSAFE = /\binitDataUnsafe\b/;
const TMA_DISPLAY_ONLY = /\binitDataUnsafe\??\.user\??\.(?:first_name|last_name|username|language_code|photo_url|is_premium)\b/;
const TMA_AUTH_BOUNDARY_HINT = /\b(?:auth|role|admin|session|permission|guard|verify|token|tenant|owner|login|grant|allow|balance|pay|withdraw|order|checkout|wallet|api|backend|server|middleware|controller|service|route)\b/i;
const RAW_SQL_OR_NOSQL = /\$(?:queryRawUnsafe|executeRawUnsafe)\s*\(|\$where\b|\.(?:query|raw)\s*\(\s*`[^`]*\$\{/;
const SSRF_METADATA = new RegExp(`\\b${["169", "254", "169", "254"].join("\\.")}\\b|fd00:ec2::254|\\bmetadata\\.google\\.internal\\b`, "i");
const SSRF_BLOCKLIST_DEFENSIVE = /\b(?:BLOCK(?:ED|LIST)?|DENY(?:LIST)?|FORBIDDEN|DISALLOWED|REJECT(?:ED)?|PRIVATE_IP)[A-Z0-9_]*\b/i;
const SSRF_REQ_FETCH = /(?:(?<![.\w$])fetch|\b(?:globalThis|window)\.fetch|\baxios(?:\.(?:get|post|put|delete|request))?)\s*\(\s*req\.(?:body|query|params)\b/;
export const CORS_WILDCARD = /(?:['"]?origin['"]?\s*:\s*['"]\*['"]|['"]?Access-Control-Allow-Origin['"]?\s*[:=,]\s*['"]\*['"])/i;
export const CORS_CREDENTIALS = /(?:['"]?credentials['"]?\s*:\s*true\b|['"]?Access-Control-Allow-Credentials['"]?\s*[:=,]\s*['"]?true\b)/i;
const UNTRUSTED_XFF = /x-forwarded-for/i;
const XFF_SECURITY_HINT = /\b(?:rate|limit|allow|block|ban|ip|auth|whitelist|trust|geo)\b/i;
const TRUSTED_AUTH_HEADER_NAME = "x-(?:forwarded-user|forwarded-email|forwarded-preferred-username|remote-user|authenticated-user|auth-request-user|consumer-username|consumer-custom-id|webauth-user|is-admin|original-url|rewrite-url)";
const TRUSTED_AUTH_HEADER_LITERAL = new RegExp(`['"\`]${TRUSTED_AUTH_HEADER_NAME}['"\`]`, "i");
const TRUSTED_HEADER_DEFENSIVE_CALL = new RegExp(
  `(?:\\b(?:delete|removeHeader|unset)\\s*\\(\\s*['"\`]${TRUSTED_AUTH_HEADER_NAME}['"\`]\\s*\\)|\\b(?:delete|del)\\s+[A-Za-z0-9_$.?]{1,80}\\[\\s*['"\`]${TRUSTED_AUTH_HEADER_NAME}['"\`]\\s*\\])`,
  "gi",
);
const TRUSTED_HEADER_STRIP_LIST_DECL = /\b(?:STRIP|DENY|BLOCK|FORBIDDEN|DROP)_[A-Z0-9_]{0,32}HEADERS?\s*=\s*(?:new\s+Set\s*\(\s*)?\[/i;
const TRUSTED_HEADER_READ_EXPR = /\b(?:req|request)\.headers\b|\.(?:get|getHeader|header)\s*\(/i;
const PURE_HEADER_ARRAY_ITEM = /^\s*['"`]x-[a-z-]+['"`]\s*,?\s*$/i;
const JSON_DATA_FILE_RE = /\.jsonc?$/i;
const NODE_SHA3_256 = /\bcreateHash\s*\(\s*['"]sha3-256['"]\s*\)/i;
const WEB3_CONTEXT_PATH = /(?:^|[/_.-])(?:eth|ethereum|evm|sol|solidity|ton|web3|wallet|signer|tx|contract|contracts|chain|abi|keccak|merkle)(?:$|[/_.-])/i;
export const WORKFLOW_PATH = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;
const LINT_CONFIG_PATH = /(?:^|\/)(?:\.?eslintrc(?:\.[^/]+)?|eslint\.config\.[^/]+|biome\.jsonc?|tsconfig(?:\.[^/]+)?\.json|\.npmrc)$/i;
const OPTIONAL_FACT_FALLBACK = /\b(?:amount|balance|price|fee|margin|pnl|qty|quantity|limit|threshold|nonce|rate|quota|cap|timeout|minConfirmations|decimals|allowance)\b[^;,\n()]*\?\?\s*(?:0n?\b|false\b|\[\s*\])/;
const IDOR_CALL_HEAD = /\.(?:findUnique|findFirst|update|delete)\s*\(\s*\{/;
const IDOR_LOOKUP = /\.(?:findUnique|findFirst|update|delete)\s*\(\s*\{\s*where\s*:\s*\{\s*id\s*(?::\s*[^},]+)?\s*\}\s*(?:,|\})/;
const OWNER_SCOPE_KEY = /\b(?:userId|ownerId|tenantId|orgId|organizationId|accountId)\b/;
const WORKFLOW_UNPINNED_ACTION = /^\s*(?:-\s*)?uses:\s*["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+)@([^\s#'"]+)["']?/;
const WORKFLOW_SHA40 = /^[0-9a-f]{40}$/i;
const WORKFLOW_UNTRUSTED_EXPR = /\$\{\{\s*github\.event\.(?:pull_request\.(?:title|body|head\.(?:ref|label|repo\.full_name))|issue\.(?:title|body)|comment\.body)\b/;
const CONFIG_WEAKENING = /(?:"(?:strict|noImplicitAny|strictNullChecks)"\s*:\s*false\b|strict-ssl\s*=\s*false|ignore-scripts\s*=\s*false|["'](?:@typescript-eslint\/no-explicit-any|security\/[^"']+|no-eval)["']\s*:\s*(?:\[\s*)?(?:0|"off"|'off')(?:\s*[,\]])?)/i;

function stripHashCommentLine(line) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === "\\" && quote === '"') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#") return line.slice(0, i);
  }
  return line;
}

function stripHashCommentsAll(text) {
  return String(text ?? "").split("\n").map(stripHashCommentLine).join("\n");
}

function maskStringsInline(line) {
  let out = "";
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      out += " ";
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        escaped = true;
        out += " ";
      } else if (ch === quote) {
        quote = null;
        out += ch;
      } else {
        out += " ";
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      continue;
    }
    out += ch;
  }
  return out;
}

function prepareAddedLines(added, path) {
  const isHash = HASH_COMMENT_FILE_RE.test(path);
  const isCStyle = !isHash && (C_STYLE_COMMENT_FILE_RE.test(path) || !path.includes("."));
  const ext = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "js";
  let inBlock = false;
  let prevLine = -2;
  let prevHunk = -1;
  return added.map((a) => {
    const contiguous = a.line === prevLine + 1 && (a.hunkIndex ?? 0) === prevHunk;
    if (!contiguous) inBlock = false;
    prevLine = a.line;
    prevHunk = a.hunkIndex ?? 0;

    if (isHash) {
      const noComments = stripHashCommentLine(a.text);
      return { ...a, noComments, masked: maskStringsInline(noComments) };
    }
    if (!isCStyle) {
      return { ...a, noComments: a.text, masked: maskStringsInline(a.text) };
    }
    let work = a.text;
    if (inBlock) {
      const endIdx = work.indexOf("*/");
      if (endIdx === -1) {
        return { ...a, noComments: "", masked: "" };
      }
      work = " ".repeat(endIdx + 2) + work.slice(endIdx + 2);
      inBlock = false;
    }
    const stripped = stripCommentsKeepStrings(work, ext);
    const openBlock = stripped.indexOf("/*");
    if (openBlock !== -1 && stripped.indexOf("*/", openBlock + 2) === -1) {
      inBlock = true;
      const before = stripped.slice(0, openBlock);
      return { ...a, noComments: before, masked: maskStringsAndComments(before, ext) };
    }
    if (work.includes("/*") && work.indexOf("*/", work.indexOf("/*") + 2) === -1 && !stripped.includes("/*")) {
      inBlock = true;
    }
    return { ...a, noComments: stripped, masked: maskStringsAndComments(stripped, ext) };
  });
}

function hasCorsPairInWindow(lines, idx, fullFileLines, lineNumber) {
  const hunkId = lines[idx].hunkIndex ?? 0;
  const hunkText = lines.filter((x) => (x.hunkIndex ?? 0) === hunkId).map((x) => x.noComments).join("\n");
  if (CORS_WILDCARD.test(hunkText) && CORS_CREDENTIALS.test(hunkText)) return true;
  if (fullFileLines && lineNumber >= 1) {
    const start = Math.max(0, lineNumber - 16);
    const end = Math.min(fullFileLines.length, lineNumber + 15);
    const win = fullFileLines.slice(start, end).join("\n");
    if (CORS_WILDCARD.test(win) && CORS_CREDENTIALS.test(win)) return true;
  }
  return false;
}

function isTrustedHeaderStripListLine(lines, idx, fullFileLines, lineNumber) {
  const nc = lines[idx].noComments;
  if (TRUSTED_HEADER_STRIP_LIST_DECL.test(nc) && !TRUSTED_HEADER_READ_EXPR.test(nc)) return true;
  if (!PURE_HEADER_ARRAY_ITEM.test(nc)) return false;
  if (fullFileLines && lineNumber >= 2) {
    const start = Math.max(0, lineNumber - 13);
    for (let i = lineNumber - 2; i >= start; i -= 1) {
      const prev = fullFileLines[i] ?? "";
      if (TRUSTED_HEADER_STRIP_LIST_DECL.test(prev)) return true;
      if (/[\];]/.test(prev)) break;
    }
  }
  for (let j = idx - 1; j >= 0 && j >= idx - 12; j -= 1) {
    if (lines[j].line !== lines[j + 1].line - 1) break;
    const prev = lines[j].noComments;
    if (TRUSTED_HEADER_STRIP_LIST_DECL.test(prev)) return true;
    if (/[\];]/.test(prev)) break;
  }
  return false;
}

function hasUnsafeTrustedAuthHeader(nc, lines, idx, fullFileLines, lineNumber, path) {
  if (JSON_DATA_FILE_RE.test(path)) return false;
  if (!TRUSTED_AUTH_HEADER_LITERAL.test(nc)) return false;
  if (isTrustedHeaderStripListLine(lines, idx, fullFileLines, lineNumber)) return false;
  const residual = nc.replace(TRUSTED_HEADER_DEFENSIVE_CALL, "");
  return TRUSTED_AUTH_HEADER_LITERAL.test(residual);
}

export function scanStackSecurityRules(fileDiff, { path, domainProfile, highRiskDomains, criticalPath, migrationPath, fullFileText = null }) {
  const findings = [];
  const prepared = prepareAddedLines(fileDiff.added, path);
  const fullFileLines = fullFileText ? fullFileText.split("\n").map((l) => (HASH_COMMENT_FILE_RE.test(path) ? stripHashCommentLine(l) : stripCommentsKeepStrings(l, "js"))) : null;

  if (WORKFLOW_PATH.test(path)) {
    const addedNoComments = prepared.map((x) => x.noComments).join("\n");
    const hasPrTarget = /\bpull_request_target\b/.test(addedNoComments) || (fullFileText ? /\bpull_request_target\b/.test(stripHashCommentsAll(fullFileText)) : false);
    for (const a of prepared) {
      if (hasPrTarget && WORKFLOW_UNTRUSTED_EXPR.test(a.noComments)) {
        findings.push({
          rule: "gh-actions-untrusted-workflow",
          severity: "CONFIRMED",
          path,
          line: a.line,
          fingerprint: fingerprintFinding({ rule: "gh-actions-untrusted-workflow", path }, a.text),
          detail: "pull_request_target interpolates untrusted PR metadata in workflow expression (script injection / pwn-request risk)",
        });
      }
      const actMatch = WORKFLOW_UNPINNED_ACTION.exec(a.noComments);
      if (actMatch && !actMatch[1].includes("//") && !actMatch[1].endsWith("/") && !actMatch[1].startsWith("actions/") && !WORKFLOW_SHA40.test(actMatch[2])) {
        findings.push({
          rule: "gh-actions-unpinned-action",
          severity: "LEAD",
          path,
          line: a.line,
          fingerprint: fingerprintFinding({ rule: "gh-actions-unpinned-action", path }, a.text),
          detail: `third-party GitHub Action "${actMatch[1]}@${actMatch[2]}" is not pinned to a full 40-char commit SHA`,
        });
      }
    }
    return findings;
  }

  if (LINT_CONFIG_PATH.test(path)) {
    for (const a of prepared) {
      if (CONFIG_WEAKENING.test(a.noComments)) {
        findings.push({
          rule: "config-protection-weakening",
          severity: "CONFIRMED",
          path,
          line: a.line,
          fingerprint: fingerprintFinding({ rule: "config-protection-weakening", path }, a.text),
          detail: "weakens TypeScript/linter/npm security configuration instead of fixing the underlying defect",
        });
      }
    }
  }

  if (migrationPath.test(path)) return findings;

  const fileCodeWithStrings = prepared.map((x) => x.noComments).join("\n");
  const fileCodeOnly = prepared.map((x) => x.masked).join("\n");
  const hasJwtVerifyInCode = /\bjwt\.verify\s*\(/.test(fileCodeOnly);
  const reportedCorsHunks = new Set();

  for (let idx = 0; idx < prepared.length; idx += 1) {
    const a = prepared[idx];
    const nc = a.noComments;
    const masked = a.masked;
    if (!nc.trim()) continue;

    if (NEXT_MIDDLEWARE_BYPASS.test(nc) && !NEXT_MIDDLEWARE_DEFENSIVE.test(nc)) {
      findings.push({
        rule: "nextjs-middleware-bypass-header",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "nextjs-middleware-bypass-header", path }, a.text),
        detail: "references x-middleware-subrequest header (CVE-2025-29927 middleware bypass surface); strip at proxy and re-verify auth in Server Actions",
      });
    }
    const isJwtAlgNone = JWT_ALG_NONE_ARRAY.test(nc) || (JWT_ALG_NONE_SINGLE.test(nc) && JWT_CONTEXT_HINT.test(`${path} ${fileCodeWithStrings}`));
    const isJwtDecodeUnverified = JWT_DECODE_AUTH.test(masked) && JWT_AUTH_HINT.test(`${path} ${fileCodeWithStrings}`) && !hasJwtVerifyInCode;
    if (isJwtAlgNone || isJwtDecodeUnverified) {
      findings.push({
        rule: "jwt-unverified-auth",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "jwt-unverified-auth", path }, a.text),
        detail: "JWT decoded without cryptographic signature verification or permits alg:none",
      });
    }
    const isTmaInitUnsafe =
      TMA_INITDATA_UNSAFE.test(masked) &&
      TMA_AUTH_BOUNDARY_HINT.test(`${path} ${nc}`) &&
      !(TMA_DISPLAY_ONLY.test(nc) && !/(?:auth|server|api|middleware|controller|guard|route|backend)/i.test(path));
    if (TMA_POSTMESSAGE_WILDCARD.test(nc) || isTmaInitUnsafe) {
      findings.push({
        rule: "tma-postmessage-or-initdata-unsafe",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "tma-postmessage-or-initdata-unsafe", path }, a.text),
        detail: "wildcard postMessage('*') or unverified Telegram initDataUnsafe used on an auth/state boundary",
      });
    }
    if (RAW_SQL_OR_NOSQL.test(nc)) {
      findings.push({
        rule: "raw-sql-or-nosql-injection",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "raw-sql-or-nosql-injection", path }, a.text),
        detail: "unsafe raw SQL/NoSQL execution ($queryRawUnsafe, $where, or interpolated template query); use parameterized queries",
      });
    }
    if ((SSRF_METADATA.test(nc) && !SSRF_BLOCKLIST_DEFENSIVE.test(nc)) || SSRF_REQ_FETCH.test(masked)) {
      findings.push({
        rule: "ssrf-metadata-or-unvalidated-fetch",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "ssrf-metadata-or-unvalidated-fetch", path }, a.text),
        detail: "cloud IMDS metadata endpoint (link-local IPv4 / fd00:ec2::254) or unvalidated request-controlled URL passed directly to outbound fetch",
      });
    }
    const hunkKey = a.hunkIndex ?? 0;
    if (!reportedCorsHunks.has(hunkKey) && (CORS_WILDCARD.test(nc) || CORS_CREDENTIALS.test(nc)) && hasCorsPairInWindow(prepared, idx, fullFileLines, a.line)) {
      reportedCorsHunks.add(hunkKey);
      findings.push({
        rule: "cors-wildcard-credentials",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "cors-wildcard-credentials", path }, a.text),
        detail: "wildcard CORS origin paired with credentials:true exposes authenticated responses across origins",
      });
    }
    if (UNTRUSTED_XFF.test(nc) && XFF_SECURITY_HINT.test(`${path} ${nc}`)) {
      findings.push({
        rule: "untrusted-forwarded-for",
        severity: "LEAD",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "untrusted-forwarded-for", path }, a.text),
        detail: "trusting client-supplied X-Forwarded-For for rate-limiting or IP allowlisting is spoofable without pinned proxy hops",
      });
    }
    if (hasUnsafeTrustedAuthHeader(nc, prepared, idx, fullFileLines, a.line, path)) {
      findings.push({
        rule: "trusted-header-auth",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "trusted-header-auth", path }, a.text),
        detail: "trusting spoofable internal identity or routing header (X-Forwarded-User/X-Remote-User/X-Original-URL/etc.) enables auth or access-control bypass unless stripped and verified at a trusted edge",
      });
    }
    if (NODE_SHA3_256.test(nc) && (WEB3_CONTEXT_PATH.test(path) || domainProfile === "cex-dex")) {
      findings.push({
        rule: "keccak-sha3-confusion",
        severity: "CONFIRMED",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "keccak-sha3-confusion", path }, a.text),
        detail: "Node crypto sha3-256 (NIST FIPS 202) differs from Ethereum/EVM Keccak-256 padding; verify intended hash standard",
      });
    }
    if (IDOR_CALL_HEAD.test(masked)) {
      let blockMasked = masked;
      let blockRaw = a.text;
      if (!IDOR_LOOKUP.test(blockMasked)) {
        for (let j = idx + 1; j < prepared.length && j <= idx + 6; j += 1) {
          if (prepared[j].line !== prepared[j - 1].line + 1) break;
          blockMasked += ` ${prepared[j].masked}`;
          blockRaw += `\n${prepared[j].text}`;
          if (IDOR_LOOKUP.test(blockMasked)) break;
        }
      }
      if (IDOR_LOOKUP.test(blockMasked) && !OWNER_SCOPE_KEY.test(blockMasked)) {
        findings.push({
          rule: "idor-missing-owner-scope",
          severity: "LEAD",
          path,
          line: a.line,
          fingerprint: fingerprintFinding({ rule: "idor-missing-owner-scope", path }, blockRaw),
          detail: "record lookup/mutation scoped only by id without userId/ownerId/tenantId ownership predicate (verify IDOR guard)",
        });
      }
    }
    if (highRiskDomains.has(domainProfile) && criticalPath.test(`${path} ${nc}`) && OPTIONAL_FACT_FALLBACK.test(masked)) {
      findings.push({
        rule: "optional-fact-default-guard",
        severity: "LEAD",
        path,
        line: a.line,
        fingerprint: fingerprintFinding({ rule: "optional-fact-default-guard", path }, a.text),
        detail: "silent fallback (?? 0 / 0n / false / []) on critical monetary, limit, or auth fact can mask missing data as valid zero",
      });
    }
  }
  return findings;
}

export function shouldKeepAstGrepHit({ rule, path, snippet, fileText, domainProfile }) {
  if (rule === "keccak-sha3-confusion") {
    return WEB3_CONTEXT_PATH.test(path) || domainProfile === "cex-dex";
  }
  if (rule === "jwt-unverified-auth") {
    const strippedFile = maskStringsAndComments(fileText ?? snippet, "js");
    if (/\bjwt\.verify\s*\(/.test(strippedFile)) return false;
    return JWT_AUTH_HINT.test(`${path} ${fileText ?? snippet}`);
  }
  if (rule === "tma-postmessage-or-initdata-unsafe") {
    if (TMA_POSTMESSAGE_WILDCARD.test(snippet)) return true;
    if (TMA_INITDATA_UNSAFE.test(snippet)) {
      if (TMA_DISPLAY_ONLY.test(snippet) && !/(?:auth|server|api|middleware|controller|guard|route|backend)/i.test(path)) return false;
      return TMA_AUTH_BOUNDARY_HINT.test(`${path} ${snippet}`);
    }
    return false;
  }
  if (rule === "raw-sql-or-nosql-injection") {
    return RAW_SQL_OR_NOSQL.test(snippet);
  }
  return true;
}
