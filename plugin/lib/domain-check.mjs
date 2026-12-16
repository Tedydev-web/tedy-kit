import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { maskStringsAndComments } from "./comment-scan.mjs";
import { CORS_CREDENTIALS, CORS_WILDCARD, scanStackSecurityRules, shouldKeepAstGrepHit, WORKFLOW_PATH } from "./domain-check-rules.mjs";
import { buildDiffContextPack, fingerprintFinding, verifyFindingQuotes } from "./domain-context.mjs";
import { resolveMap } from "./project-map.mjs";
import { formatRetractedAppendix, parseReviewerMarkdown, parseReviewerRetracted, stripQuotedSpans, verifyReviewerFindings } from "./review-precision.mjs";
import { safeSpawnSync } from "./process-safety.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export { buildDiffContextPack, fingerprintFinding, formatRetractedAppendix, parseReviewerMarkdown, parseReviewerRetracted, stripQuotedSpans, verifyFindingQuotes, verifyReviewerFindings };

const DEFAULT_HAZARD_RULES = fileURLToPath(new URL("../shared/ast-rules/domain-hazards.yml", import.meta.url));

const USAGE =
  "usage: domain-check.mjs [scan] [--repo <dir>] [--base <ref>] [--head <ref>] [--domain <web2|fintech-ledger|cex-dex|security-critical>] [--topology <solo|feature-owner|multi-team>] [--context] [--budget <tokens>] [--json] | --help";

const VALID_DOMAINS = new Set(["web2", "fintech-ledger", "cex-dex", "security-critical"]);
const VALID_TOPOLOGIES = new Set(["solo", "feature-owner", "multi-team"]);
const HIGH_RISK_DOMAINS = new Set(["fintech-ledger", "cex-dex", "security-critical"]);
const MONEY_DOMAINS = new Set(["fintech-ledger", "cex-dex"]);
const TEST_OR_DOC_PATH = /(?:^|\/)(?:__tests__|tests?|spec|docs?|examples?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\.md$/i;
const MIGRATION_PATH = /(?:^|\/)(?:migrations?|prisma\/migrations|db\/migrate)\/|\.(?:sql)$/i;
const CRITICAL_PATH = /(?:match|order|settle|ledger|wallet|withdraw|transfer|payment|charge|balance|auth|sign|crypto|token|nonce)/i;

const MONEY_ID = /\b(?:amount|balance|price|fee|margin|pnl|qty|quantity|wei|satoshi|lamport|cents|principal|payout|credit|debit|totalAmount|fillPrice)\b/i;
const DIRECT_FLOAT_OP = /\b(?:parseFloat|Number)\s*\(|Math\.(?:round|floor|ceil)\s*\(|\*\s*0\.\d+|\*\s*[1-9]\d*\.\d+/;
const TAINT_FLOAT_SOURCE = /\bparseFloat\s*\(|Math\.(?:round|floor|ceil)\s*\(|\*\s*0\.\d+|\*\s*[1-9]\d*\.\d+/;
const MONEY_ASSIGN_LHS = /(?:(?:const|let|var)\s+|[\s,;{])(?:amount|balance|price|fee|margin|pnl|qty|quantity|wei|satoshi|lamport|cents|principal|payout|credit|debit|totalAmount|fillPrice)\b\s*[+\-*/%]?=/i;
const NON_DET_RNG = /\bMath\.random\s*\(/;
const SWALLOWED_ERR = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\.catch\s*\(\s*\([^)]*\)\s*=>\s*(?:\{\s*\}|null|undefined)\s*\)|\.ok\s*\(\s*\)/;
const MULTILINE_CATCH_OPEN = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;
const CATCH_ESCAPE = /\b(?:throw|return|reject|abort|process\.exit|fail)\b/;
const SECURITY_CALL = /\b(?:verify[A-Z]\w*|verify\b|checkSignature|timingSafeEqual|constantTime\w*|authorize\w*|rateLimit\w*|UseGuards|requireAuth|validateToken)\b/;
const DESTRUCTIVE_DDL = /\b(?:DROP\s+(?:COLUMN|TABLE|INDEX)|RENAME\s+(?:COLUMN|TO)|ALTER\s+(?:COLUMN\s+\S+\s+)?TYPE\b)/i;

const PURE_TEMPLATE_TO_FIXED = /\$\{\s*[A-Za-z_$][\w$.]*\.toFixed\s*\(\s*\d*\s*\)\s*\}/g;
const PURE_JSX_TO_FIXED = />\s*\{\s*[A-Za-z_$][\w$.]*\.toFixed\s*\(\s*\d*\s*\)\s*\}\s*</g;

function isPureDisplayToFixed(lineText) {
  if (!/\.toFixed\s*\(/.test(lineText) || DIRECT_FLOAT_OP.test(lineText)) return false;
  const stripped = lineText.replace(PURE_TEMPLATE_TO_FIXED, "0").replace(PURE_JSX_TO_FIXED, ">0<");
  if (stripped === lineText) return false;
  return !/\.toFixed\s*\(/.test(stripped) && !DIRECT_FLOAT_OP.test(stripped);
}

function hasMoneyFloatHazard(lineText, taintedIds = new Set()) {
  if (!MONEY_ID.test(lineText)) return false;
  if (DIRECT_FLOAT_OP.test(lineText)) return true;
  if (/\.toFixed\s*\(/.test(lineText)) return !isPureDisplayToFixed(lineText);
  if (taintedIds.size > 0 && (MONEY_ASSIGN_LHS.test(lineText) || /[+\-*/%]/.test(lineText))) {
    for (const id of taintedIds) {
      if (new RegExp(`\\b${id.replace(/\$/g, "\\$")}\\b`).test(lineText) && !isPureDisplayToFixed(lineText)) return true;
    }
  }
  return false;
}

function readSwallowedMultilineCatch(added, startIdx) {
  const first = added[startIdx];
  const catchMatch = MULTILINE_CATCH_OPEN.exec(first.text);
  if (!catchMatch) return null;
  const lines = [];
  for (let j = startIdx; j < added.length && j < startIdx + 12; j += 1) {
    if (j > startIdx && added[j].line !== added[j - 1].line + 1) return null;
    lines.push(added[j].text);
    const masked = maskStringsAndComments(lines.join("\n").slice(catchMatch.index));
    let depth = 0;
    for (const ch of masked) {
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
    }
    if (depth === 0 && j > startIdx) {
      const openBrace = masked.indexOf("{");
      const closeBrace = masked.lastIndexOf("}");
      const body = openBrace !== -1 && closeBrace > openBrace ? masked.slice(openBrace + 1, closeBrace) : "";
      return CATCH_ESCAPE.test(body) ? null : { endIdx: j, snippet: lines.join("\n") };
    }
  }
  return null;
}

function parseUnifiedDiff(patchText) {
  const files = [];
  let current = null;
  let inHeader = false;
  let oldLine = 0;
  let newLine = 0;
  let hunkIndex = 0;
  for (const raw of String(patchText ?? "").split("\n")) {
    if (raw.startsWith("diff --git ")) {
      current = { oldPath: null, newPath: null, added: [], removed: [] };
      files.push(current);
      inHeader = true;
      hunkIndex = 0;
      continue;
    }
    if (!current) continue;
    if (inHeader && raw.startsWith("--- ")) {
      current.oldPath = raw.slice(4).trim().replace(/^a\//, "");
      continue;
    }
    if (inHeader && raw.startsWith("+++ ")) {
      current.newPath = raw.slice(4).trim().replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      inHeader = false;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      hunkIndex += 1;
      continue;
    }
    if (inHeader) continue;
    if (raw.startsWith("+")) {
      current.added.push({ line: newLine, text: raw.slice(1), hunkIndex });
      newLine += 1;
    } else if (raw.startsWith("-")) {
      current.removed.push({ line: oldLine, text: raw.slice(1) });
      oldLine += 1;
    } else if (raw.startsWith(" ")) {
      oldLine += 1;
      newLine += 1;
    }
  }
  return files;
}

function comparesMoney(code) {
  const expression = /\b([\w$]+)\s*(?:[<>]=?|[=!]==?)\s*(-?[\w$]+(?:\.[\w$]+)*)/g;
  for (const match of code.matchAll(expression)) {
    if (/^\s*(?:[>,]|<\/)/.test(code.slice(match.index + match[0].length))) continue;
    if (MONEY_ID.test(match[1]) || MONEY_ID.test(match[2].split(".").at(-1))) return true;
  }
  return false;
}

export function reviewChecklist(patch, domainProfile, files = parseUnifiedDiff(patch), contents) {
  if (!HIGH_RISK_DOMAINS.has(domainProfile)) return [];
  const questions = new Map();
  for (const file of files) {
    const path = file.newPath;
    if (!path || TEST_OR_DOC_PATH.test(path) || !/\.[cm]?[jt]sx?$/i.test(path)) continue;
    const source = contents?.get(path);
    if (contents && !source) continue;
    const masked = source && maskStringsAndComments(source).split("\n");
    for (const { line, text } of file.added) {
      const code = masked ? masked[line - 1] ?? "" : maskStringsAndComments(text);
      const add = (id, check) => {
        if (!questions.has(id)) questions.set(id, { id, path, line, check });
      };
      if (MONEY_DOMAINS.has(domainProfile) && comparesMoney(code)) {
        add("amount-boundary", "Check the smallest representable unit below, equal to and above the limit against the documented rounding and inclusion rules.");
      }
      if (/\b(?:principal|userId|user|identity|role|tenantId)\s*=\s*(?:request|req|ctx)\.headers\b/i.test(code)) {
        add("identity-source", "Confirm the value reaches an authorization decision and identify the trusted verifier. Require a documented trust boundary and rejection test before reporting a defect.");
      }
    }
  }
  return [...questions.values()];
}

export function scanDiffText(patchText, { domainProfile = "web2", topology = "feature-owner", fileContents = null } = {}) {
  const findings = [];
  const files = parseUnifiedDiff(patchText);
  for (const f of files) {
    const path = f.newPath && f.newPath !== "/dev/null" ? f.newPath : f.oldPath || "";
    if (!path) continue;
    const isTestOrDoc = TEST_OR_DOC_PATH.test(path);

    if (!isTestOrDoc && MONEY_DOMAINS.has(domainProfile)) {
      const floatTaintedVars = new Map();
      for (const a of f.added) {
        for (const [id, lineAt] of floatTaintedVars) {
          if (a.line - lineAt > 25) floatTaintedVars.delete(id);
        }
        const decl = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(.+)$/.exec(a.text);
        if (decl && TAINT_FLOAT_SOURCE.test(decl[2]) && !MONEY_ID.test(decl[1])) {
          floatTaintedVars.set(decl[1], a.line);
        }
        if (hasMoneyFloatHazard(a.text, new Set(floatTaintedVars.keys()))) {
          findings.push({
            rule: "float-money-arithmetic",
            severity: "CONFIRMED",
            path,
            line: a.line,
            fingerprint: fingerprintFinding({ rule: "float-money-arithmetic", path }, a.text),
            detail: "IEEE-754 float conversion/multiplication on monetary or quantity identifier; use BigInt base units or exact Decimal",
          });
        }
      }
    }

    if (!isTestOrDoc && HIGH_RISK_DOMAINS.has(domainProfile)) {
      for (let idx = 0; idx < f.added.length; idx += 1) {
        const a = f.added[idx];
        if (NON_DET_RNG.test(a.text) && CRITICAL_PATH.test(`${path} ${a.text}`)) {
          findings.push({
            rule: "non-deterministic-rng",
            severity: "CONFIRMED",
            path,
            line: a.line,
            fingerprint: fingerprintFinding({ rule: "non-deterministic-rng", path }, a.text),
            detail: "Math.random() on critical domain path breaks replay determinism and cryptographic safety",
          });
        }
        if (SWALLOWED_ERR.test(a.text) && CRITICAL_PATH.test(`${path} ${a.text}`)) {
          findings.push({
            rule: "swallowed-critical-error",
            severity: "CONFIRMED",
            path,
            line: a.line,
            fingerprint: fingerprintFinding({ rule: "swallowed-critical-error", path }, a.text),
            detail: "swallowed error on settlement/ledger/auth path risks partial state corruption",
          });
          continue;
        }
        const multi = readSwallowedMultilineCatch(f.added, idx);
        if (multi && CRITICAL_PATH.test(`${path} ${multi.snippet}`)) {
          findings.push({
            rule: "swallowed-critical-error",
            severity: "CONFIRMED",
            path,
            line: a.line,
            fingerprint: fingerprintFinding({ rule: "swallowed-critical-error", path }, multi.snippet),
            detail: "swallowed error on settlement/ledger/auth path risks partial state corruption",
          });
          idx = multi.endIdx;
        }
      }
    }

    if (HIGH_RISK_DOMAINS.has(domainProfile) && !isTestOrDoc) {
      const addedBlob = f.added.map((x) => x.text).join("\n");
      for (const rem of f.removed) {
        const m = SECURITY_CALL.exec(rem.text);
        if (m && !addedBlob.includes(m[0])) {
          findings.push({
            rule: "deleted-security-guard",
            severity: "LEAD",
            path: f.oldPath || path,
            line: rem.line,
            symbol: m[0],
            detail: `removed guard/verification call "${m[0]}" without replacement in hunk`,
          });
        }
      }
    }

    if (!isTestOrDoc) {
      const fullFileText = fileContents instanceof Map ? (fileContents.get(path) ?? null) : null;
      findings.push(
        ...scanStackSecurityRules(f, {
          path,
          domainProfile,
          highRiskDomains: HIGH_RISK_DOMAINS,
          criticalPath: CRITICAL_PATH,
          migrationPath: MIGRATION_PATH,
          fullFileText,
        }),
      );
    }

    if ((topology === "multi-team" || MONEY_DOMAINS.has(domainProfile)) && MIGRATION_PATH.test(path)) {
      for (const a of f.added) {
        if (DESTRUCTIVE_DDL.test(a.text)) {
          findings.push({
            rule: "destructive-migration-ddl",
            severity: "CONFIRMED",
            path,
            line: a.line,
            detail: "destructive DDL in live migration; use expand-and-contract migration steps",
          });
        }
      }
    }
  }
  return findings;
}

function codeownersMatchPattern(pattern, relPath) {
  const clean = pattern.trim();
  if (!clean || clean.startsWith("#")) return false;
  if (clean === "*" || clean === "**") return true;
  const anchored = clean.startsWith("/");
  const norm = clean.replace(/^\//, "");
  if (norm.endsWith("/")) {
    const dir = norm.slice(0, -1);
    if (!dir.includes("*")) {
      return anchored
        ? relPath === dir || relPath.startsWith(`${dir}/`)
        : relPath === dir || relPath.startsWith(`${dir}/`) || relPath.includes(`/${dir}/`) || relPath.endsWith(`/${dir}`);
    }
  }
  const hasSlash = anchored || norm.slice(0, -1).includes("/");
  const regexBody = norm
    .replace(/\/$/, "/**")
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\/\*\*\//g, "\0SLASH_GLOBSTAR_SLASH\0")
    .replace(/\*\*/g, "\0GLOBSTAR\0")
    .replace(/\*/g, "[^/]*")
    .replace(/\0SLASH_GLOBSTAR_SLASH\0/g, "(?:/.+)?/")
    .replace(/\0GLOBSTAR\0/g, ".*");
  const prefix = hasSlash ? "^" : "(?:^|/)";
  const suffix = norm.includes("*") ? "$" : "(?:$|/.*$)";
  return new RegExp(`${prefix}${regexBody}${suffix}`).test(relPath);
}

export function checkCodeownersIntersections(repoDir, changedPaths) {
  const candidates = [join(repoDir, ".github/CODEOWNERS"), join(repoDir, "CODEOWNERS"), join(repoDir, "docs/CODEOWNERS")];
  const coFile = candidates.find((p) => existsSync(p));
  if (!coFile) return [];
  const rules = readFileSync(coFile, "utf8")
    .split("\n")
    .map((l) => l.replace(/\s+#.*$/, "").trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [pat, ...owners] = l.split(/\s+/);
      return { pat, owners: owners.filter((o) => o.startsWith("@") || o.includes("@")) };
    });
  const out = [];
  for (const relPath of changedPaths) {
    let matchedOwners = [];
    for (const r of rules) {
      if (codeownersMatchPattern(r.pat, relPath)) matchedOwners = r.owners;
    }
    if (matchedOwners.length >= 2) {
      out.push({
        rule: "codeowners-multi-owner",
        severity: "LEAD",
        path: relPath,
        line: 1,
        owners: matchedOwners,
        detail: `multi-owner intersection path (${matchedOwners.join(", ")}); coordinate breaking-contract review`,
      });
    }
  }
  return out;
}

export function findAstGrepBinary(env = process.env) {
  const override = String(env.TEDY_AST_GREP_BIN ?? "").trim();
  const candidates = override ? [override] : ["ast-grep"];
  for (const bin of candidates) {
    try {
      const res = safeSpawnSync(bin, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1500 });
      if (res.status === 0) return bin;
    } catch {}
  }
  return null;
}

export function scanFilesWithAstGrep(repoDir, relPaths, { astGrepBin = findAstGrepBinary(), ruleFile = DEFAULT_HAZARD_RULES, domainProfile = "fintech-ledger" } = {}) {
  if (!astGrepBin || !existsSync(ruleFile)) return [];
  const targets = relPaths.filter((p) => /\.[cm]?[jt]sx?$/i.test(p) && !TEST_OR_DOC_PATH.test(p) && existsSync(join(repoDir, p)));
  if (!targets.length) return [];
  try {
    const res = safeSpawnSync(astGrepBin, ["scan", "--rule", ruleFile, "--json", "--", ...targets], {
      cwd: repoDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    if (res.error || !res.stdout?.trim()) return [];
    const parsed = JSON.parse(res.stdout);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (const hit of parsed) {
      const rule = String(hit?.ruleId ?? "");
      const path = String(hit?.file ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
      const line = Number(hit?.range?.start?.line ?? 0) + 1;
      const snippet = String(hit?.text ?? "");
      if (!rule || !path) continue;
      if (rule === "float-money-arithmetic" && (!MONEY_DOMAINS.has(domainProfile) || isPureDisplayToFixed(snippet))) continue;
      if (rule === "swallowed-critical-error" && CATCH_ESCAPE.test(maskStringsAndComments(snippet))) continue;
      if ((rule === "non-deterministic-rng" || rule === "swallowed-critical-error") && !CRITICAL_PATH.test(`${path} ${snippet}`)) continue;
      const fullPath = join(repoDir, path);
      const fileText = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : snippet;
      if (!shouldKeepAstGrepHit({ rule, path, snippet, fileText, domainProfile })) continue;
      const hitSeverity = String(hit?.severity ?? "").toLowerCase() === "warning" ? "LEAD" : "CONFIRMED";
      out.push({
        rule,
        severity: hitSeverity,
        path,
        line,
        fingerprint: fingerprintFinding({ rule, path }, snippet),
        detail: String(hit?.message ?? `${rule} detected by ast-grep`),
        engine: "ast-grep",
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function scanRepoRange(repoDir, { base = "HEAD~1", head = "HEAD", domainProfile, topology, astGrepBin } = {}) {
  if (!base || !head || String(base).startsWith("-") || String(head).startsWith("-")) {
    throw new Error("base and head git refs must be non-empty and must not start with '-'");
  }
  const resolved = resolveMap(repoDir);
  const effDomain = domainProfile || resolved?.map?.domain_profile || "web2";
  const effTopology = topology || resolved?.map?.topology || "feature-owner";
  if (!VALID_DOMAINS.has(effDomain)) throw new Error(`invalid domain profile "${effDomain}"; expected one of ${[...VALID_DOMAINS].join(", ")}`);
  if (!VALID_TOPOLOGIES.has(effTopology)) throw new Error(`invalid topology "${effTopology}"; expected one of ${[...VALID_TOPOLOGIES].join(", ")}`);
  const cleanGitEnv = scrubGitEnv(process.env);
  const patch = execFileSync(
    "git",
    [...SAFE_GIT_FLAGS, "-C", repoDir, "diff", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-U0", `${base}...${head}`, "--"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env: cleanGitEnv },
  );
  const changedRaw = execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repoDir, "diff", "--no-ext-diff", "--no-textconv", "--name-only", `${base}...${head}`, "--"], { encoding: "utf8", env: cleanGitEnv });
  const changedPaths = changedRaw.split("\n").map((s) => s.trim()).filter(Boolean);
  let mergeBase = base;
  try {
    const mb = execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repoDir, "merge-base", base, head], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: cleanGitEnv }).trim();
    if (mb) mergeBase = mb;
  } catch {}

  const parsedDiff = parseUnifiedDiff(patch);
  const fileContents = new Map();
  for (const df of parsedDiff) {
    const rel = df.newPath && df.newPath !== "/dev/null" ? df.newPath : df.oldPath || "";
    if (!rel) continue;
    const reviewCandidate = HIGH_RISK_DOMAINS.has(effDomain) && /\.[cm]?[jt]sx?$/i.test(rel) && !TEST_OR_DOC_PATH.test(rel) &&
      df.added.some(a => MONEY_ID.test(a.text) || a.text.includes(".headers"));
    const needsFullContext = reviewCandidate || WORKFLOW_PATH.test(rel) || df.added.some((a) => CORS_WILDCARD.test(a.text) || CORS_CREDENTIALS.test(a.text));
    if (!needsFullContext) continue;
    try {
      const blob = execFileSync(
        "git",
        [...SAFE_GIT_FLAGS, "-C", repoDir, "show", `${head}:${rel}`],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 2 * 1024 * 1024, env: cleanGitEnv },
      );
      fileContents.set(rel, blob);
    } catch {}
  }

  const findings = scanDiffText(patch, { domainProfile: effDomain, topology: effTopology, fileContents });
  const resolvedAstBin = astGrepBin !== undefined ? astGrepBin : findAstGrepBinary();
  if (resolvedAstBin && HIGH_RISK_DOMAINS.has(effDomain)) {
    const addedLinesByPath = new Map();
    for (const df of parseUnifiedDiff(patch)) {
      const p = df.newPath && df.newPath !== "/dev/null" ? df.newPath : df.oldPath || "";
      if (p) addedLinesByPath.set(p, new Set(df.added.map((x) => x.line)));
    }
    const jsChanged = changedPaths.filter((p) => /\.[cm]?[jt]sx?$/i.test(p) && !TEST_OR_DOC_PATH.test(p) && addedLinesByPath.has(p));
    if (jsChanged.length) {
      const blobDir = mkdtempSync(join(tmpdir(), "tedy-astgrep-"));
      try {
        const materialized = [];
        for (const rel of jsChanged) {
          try {
            const blob = execFileSync(
              "git",
              [...SAFE_GIT_FLAGS, "-C", repoDir, "show", `${head}:${rel}`],
              { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024, env: cleanGitEnv },
            );
            const full = join(blobDir, rel);
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, blob, "utf8");
            materialized.push(rel);
          } catch {}
        }
        const seen = new Set(findings.map((f) => `${f.rule}:${f.path}:${f.line}`));
        for (const af of scanFilesWithAstGrep(blobDir, materialized, { astGrepBin: resolvedAstBin, domainProfile: effDomain })) {
          if (!addedLinesByPath.get(af.path)?.has(af.line)) continue;
          const key = `${af.rule}:${af.path}:${af.line}`;
          if (!seen.has(key)) {
            seen.add(key);
            findings.push(af);
          }
        }
      } finally {
        rmSync(blobDir, { recursive: true, force: true });
      }
    }
  }
  for (const item of findings) {
    if (item.rule === "deleted-security-guard" && item.line >= 1) {
      try {
        const blame = execFileSync("git", [...SAFE_GIT_FLAGS, "-C", repoDir, "blame", "-L", `${item.line},${item.line}`, "--porcelain", mergeBase, "--", item.path], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          env: cleanGitEnv,
        });
        const summary = blame.split("\n").find((l) => l.startsWith("summary "))?.slice("summary ".length).trim();
        if (summary) {
          item.blameSubject = summary;
          if (/\b(?:security|cve|auth|vuln|fix|hmac|sig)\b/i.test(summary)) item.severity = "CONFIRMED";
        }
      } catch {}
    }
  }
  if (effTopology === "multi-team") {
    findings.push(...checkCodeownersIntersections(repoDir, changedPaths));
  }
  return { ok: findings.length === 0, domainProfile: effDomain, topology: effTopology, changedFiles: changedPaths.length, findings, checklist: reviewChecklist(patch, effDomain, parsedDiff, fileContents) };
}

export function runDomainCheckCli(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  if (argv[0] === "verify-findings") {
    const file = argv[1];
    const verifyUsage = "usage: domain-check.mjs verify-findings <findings.json|findings.md|-> [--repo <dir>] [--ref <sha>] [--base <sha>] [--lens <bugs|spec|infra|standards>]\n";
    if (!file || file === "--help" || file === "-h") {
      process.stdout.write(verifyUsage);
      return file ? 0 : 2;
    }
    let vRepo = cwd;
    let vRef = "";
    let vBase = "";
    let vLens = "bugs";
    for (let i = 2; i < argv.length; i += 1) {
      if (argv[i] === "--repo" && argv[i + 1] && !argv[i + 1].startsWith("-")) vRepo = resolve(cwd, argv[++i]);
      else if (argv[i] === "--ref" && argv[i + 1] && !argv[i + 1].startsWith("-")) vRef = argv[++i];
      else if (argv[i] === "--base" && argv[i + 1] && !argv[i + 1].startsWith("-")) vBase = argv[++i];
      else if (argv[i] === "--lens" && argv[i + 1] && !argv[i + 1].startsWith("-")) vLens = argv[++i];
      else {
        process.stderr.write(verifyUsage);
        return 2;
      }
    }
    try {
      const rawText = file === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(cwd, file), "utf8");
      const trimmed = rawText.trim();
      let inputPayload = rawText;
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        const parsed = JSON.parse(trimmed);
        inputPayload = Array.isArray(parsed) ? parsed : parsed?.findings ?? [];
      }
      process.stdout.write(`${JSON.stringify(verifyReviewerFindings(vRepo, inputPayload, { ref: vRef, baseRef: vBase, lens: vLens }), null, 2)}\n`);
      return 0;
    } catch (err) {
      process.stderr.write(`domain-check verify-findings: ${err.message}\n`);
      return 2;
    }
  }
  const args = argv[0] === "scan" ? argv.slice(1) : argv;
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  let repo = cwd;
  let base = "HEAD~1";
  let head = "HEAD";
  let domainProfile;
  let topology;
  let withContext = false;
  let budget = 1500;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--repo" && args[i + 1] && !args[i + 1].startsWith("-")) repo = resolve(cwd, args[++i]);
    else if (a.startsWith("--repo=") && a.length > 7) repo = resolve(cwd, a.slice(7));
    else if (a === "--base" && args[i + 1] && !args[i + 1].startsWith("-")) base = args[++i];
    else if (a.startsWith("--base=") && a.length > 7 && !a.slice(7).startsWith("-")) base = a.slice(7);
    else if (a === "--head" && args[i + 1] && !args[i + 1].startsWith("-")) head = args[++i];
    else if (a.startsWith("--head=") && a.length > 7 && !a.slice(7).startsWith("-")) head = a.slice(7);
    else if (a === "--domain" && args[i + 1] && !args[i + 1].startsWith("-")) domainProfile = args[++i];
    else if (a.startsWith("--domain=") && a.length > 9) domainProfile = a.slice(9);
    else if (a === "--topology" && args[i + 1] && !args[i + 1].startsWith("-")) topology = args[++i];
    else if (a.startsWith("--topology=") && a.length > 11) topology = a.slice(11);
    else if (a === "--context") withContext = true;
    else if (a === "--budget" && /^\d+$/.test(args[i + 1] ?? "")) budget = Number(args[++i]);
    else if (a.startsWith("--budget=") && /^\d+$/.test(a.slice(9))) budget = Number(a.slice(9));
    else if (a === "--json") json = true;
    else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  try {
    const res = scanRepoRange(repo, { base, head, domainProfile, topology });
    if (withContext) res.contextPack = buildDiffContextPack(repo, { base, head, maxTokens: budget });
    if (json) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else if (res.ok) {
      process.stdout.write(`domain-check (${res.domainProfile}, ${res.topology}): clean across ${res.changedFiles} file(s)\n`);
    } else {
      for (const f of res.findings) {
        process.stdout.write(`[${f.severity}] ${f.rule} ${f.path}:${f.line} — ${f.detail}${f.blameSubject ? ` (blame: "${f.blameSubject}")` : ""}\n`);
      }
    }
    if (!json) for (const q of res.checklist) process.stdout.write(`[CHECK] ${JSON.stringify(q.path)}:${q.line} — ${q.check}\n`);
    return res.ok ? 0 : 1;
  } catch (err) {
    process.stderr.write(`domain-check: ${err.message}\n`);
    return 2;
  }
}

export function run(argv = process.argv.slice(2)) {
  exitAfterOutput(runDomainCheckCli(argv));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
