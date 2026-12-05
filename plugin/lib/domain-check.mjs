import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { buildDiffContextPack, fingerprintFinding, verifyFindingQuotes } from "./domain-context.mjs";
import { resolveMap } from "./project-map.mjs";

export { buildDiffContextPack, fingerprintFinding, verifyFindingQuotes };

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

function hasMoneyFloatHazard(lineText) {
  if (!MONEY_ID.test(lineText)) return false;
  if (DIRECT_FLOAT_OP.test(lineText)) return true;
  if (/\.toFixed\s*\(/.test(lineText)) return !isPureDisplayToFixed(lineText);
  return false;
}

function readSwallowedMultilineCatch(added, startIdx) {
  const first = added[startIdx];
  const catchMatch = MULTILINE_CATCH_OPEN.exec(first.text);
  if (!catchMatch) return null;
  let depth = 0;
  const lines = [];
  for (let j = startIdx; j < added.length && j < startIdx + 12; j += 1) {
    if (j > startIdx && added[j].line !== added[j - 1].line + 1) return null;
    const fullLine = added[j].text;
    const scanSlice = j === startIdx ? fullLine.slice(catchMatch.index) : fullLine;
    lines.push(fullLine);
    for (const ch of scanSlice) {
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
    }
    if (depth === 0 && j > startIdx) {
      const body = lines.slice(1, -1).join("\n");
      return CATCH_ESCAPE.test(body) ? null : { endIdx: j, snippet: lines.join("\n") };
    }
  }
  return null;
}

function parseUnifiedDiff(patchText) {
  const files = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of String(patchText ?? "").split("\n")) {
    if (raw.startsWith("diff --git ")) {
      current = { oldPath: null, newPath: null, added: [], removed: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (raw.startsWith("--- ")) {
      current.oldPath = raw.slice(4).trim().replace(/^a\//, "");
      continue;
    }
    if (raw.startsWith("+++ ")) {
      current.newPath = raw.slice(4).trim().replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      current.added.push({ line: newLine, text: raw.slice(1) });
      newLine += 1;
    } else if (raw.startsWith("-") && !raw.startsWith("---")) {
      current.removed.push({ line: oldLine, text: raw.slice(1) });
      oldLine += 1;
    } else if (raw.startsWith(" ")) {
      oldLine += 1;
      newLine += 1;
    }
  }
  return files;
}

export function scanDiffText(patchText, { domainProfile = "web2", topology = "feature-owner" } = {}) {
  const findings = [];
  const files = parseUnifiedDiff(patchText);
  for (const f of files) {
    const path = f.newPath && f.newPath !== "/dev/null" ? f.newPath : f.oldPath || "";
    if (!path) continue;
    const isTestOrDoc = TEST_OR_DOC_PATH.test(path);

    if (!isTestOrDoc && MONEY_DOMAINS.has(domainProfile)) {
      for (const a of f.added) {
        if (hasMoneyFloatHazard(a.text)) {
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

export function scanRepoRange(repoDir, { base = "HEAD~1", head = "HEAD", domainProfile, topology } = {}) {
  if (!base || !head || String(base).startsWith("-") || String(head).startsWith("-")) {
    throw new Error("base and head git refs must be non-empty and must not start with '-'");
  }
  const resolved = resolveMap(repoDir);
  const effDomain = domainProfile || resolved?.map?.domain_profile || "web2";
  const effTopology = topology || resolved?.map?.topology || "feature-owner";
  if (!VALID_DOMAINS.has(effDomain)) throw new Error(`invalid domain profile "${effDomain}"; expected one of ${[...VALID_DOMAINS].join(", ")}`);
  if (!VALID_TOPOLOGIES.has(effTopology)) throw new Error(`invalid topology "${effTopology}"; expected one of ${[...VALID_TOPOLOGIES].join(", ")}`);
  const patch = execFileSync(
    "git",
    ["-C", repoDir, "diff", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-U0", `${base}...${head}`, "--"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const changedRaw = execFileSync("git", ["-C", repoDir, "diff", "--no-ext-diff", "--name-only", `${base}...${head}`, "--"], { encoding: "utf8" });
  const changedPaths = changedRaw.split("\n").map((s) => s.trim()).filter(Boolean);
  let mergeBase = base;
  try {
    const mb = execFileSync("git", ["-C", repoDir, "merge-base", base, head], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (mb) mergeBase = mb;
  } catch {}

  const findings = scanDiffText(patch, { domainProfile: effDomain, topology: effTopology });
  for (const item of findings) {
    if (item.rule === "deleted-security-guard" && item.line >= 1) {
      try {
        const blame = execFileSync("git", ["-C", repoDir, "blame", "-L", `${item.line},${item.line}`, "--porcelain", mergeBase, "--", item.path], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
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
  return { ok: findings.length === 0, domainProfile: effDomain, topology: effTopology, changedFiles: changedPaths.length, findings };
}

export function runDomainCheckCli(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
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
