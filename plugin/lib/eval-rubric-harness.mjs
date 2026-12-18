import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

const ISO_TIMESTAMP_RE = /(?<!\d)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?![0-9A-Za-z])/;
const ASCTIME_RE = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4}\b/;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sampleMeanAndStddev(values) {
  if (!values.length) return { count: 0, mean: null, stddev: null };
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  if (values.length < 2) return { count: values.length, mean, stddev: null };
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (values.length - 1);
  return { count: values.length, mean, stddev: Math.sqrt(variance) };
}

export function validateFourStageWitness(stages, { volatileDateCheck = true } = {}) {
  const s = stages && typeof stages === "object" ? stages : {};
  const violations = [];
  const volatileFindings = [];
  const failuresPerCheck = {};

  const stageNames = ["seed", "afterEdit", "nearMiss", "afterReset"];
  for (const name of stageNames) {
    if (!s[name] || typeof s[name] !== "object") {
      violations.push(`missing required witness stage "${name}"`);
    }
  }
  if (violations.length) {
    return { ok: false, violations, volatileFindings, failuresPerCheck };
  }

  const normStage = (st) => ({
    allPass: Boolean(st.allPass),
    failedChecks: [...new Set((Array.isArray(st.failedChecks) ? st.failedChecks : []).map(String))].sort(cmp),
    expectations: Array.isArray(st.expectations) ? st.expectations : [],
  });
  const seed = normStage(s.seed);
  const afterEdit = normStage(s.afterEdit);
  const nearMiss = normStage(s.nearMiss);
  const afterReset = normStage(s.afterReset);

  if (seed.allPass || seed.failedChecks.length === 0) {
    violations.push("seed stage must fail at least one check");
  }
  if (!afterEdit.allPass || afterEdit.failedChecks.length > 0) {
    violations.push("afterEdit stage must pass every check");
  }
  if (nearMiss.allPass || nearMiss.failedChecks.length === 0) {
    violations.push("nearMiss stage must fail at least one check");
  }
  if (afterReset.allPass || afterReset.failedChecks.length === 0) {
    violations.push("afterReset stage must fail at least one check");
  }
  if (seed.failedChecks.length > 0 && afterReset.failedChecks.length > 0 && JSON.stringify(seed.failedChecks) !== JSON.stringify(afterReset.failedChecks)) {
    violations.push(`afterReset failedChecks (${afterReset.failedChecks.join(",")}) must reproduce seed failedChecks (${seed.failedChecks.join(",")})`);
  }

  for (const st of [seed, nearMiss, afterReset]) {
    for (const checkName of st.failedChecks) {
      failuresPerCheck[checkName] = (failuresPerCheck[checkName] ?? 0) + 1;
    }
  }

  if (volatileDateCheck) {
    for (const [stageName, st] of Object.entries({ seed, afterEdit, nearMiss, afterReset })) {
      for (const exp of st.expectations) {
        const text = typeof exp === "string" ? exp : String(exp?.text ?? "");
        const allowed = typeof exp === "object" && exp?.volatileAllowed === true;
        if (allowed) continue;
        if (ISO_TIMESTAMP_RE.test(text) || ASCTIME_RE.test(text)) {
          volatileFindings.push({ stage: stageName, expectation: text });
          violations.push(`volatile timestamp found in deterministic expectation (${stageName}): ${text}`);
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    volatileFindings,
    failuresPerCheck,
  };
}

function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function walkRelativeTree(rootDir) {
  const files = [];
  const dirs = [];
  if (!existsSync(rootDir)) return { files, dirs };
  function visit(cur, rel = "") {
    for (const entry of readdirSync(cur, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      const full = join(cur, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`refused symlink inside grader tree: ${nextRel}`);
      if (entry.isDirectory()) {
        dirs.push({ abs: full, rel: nextRel });
        visit(full, nextRel);
      } else if (entry.isFile()) {
        files.push({ abs: full, rel: nextRel });
      } else {
        throw new Error(`refused non-regular entry inside grader tree: ${nextRel}`);
      }
    }
  }
  visit(rootDir);
  return { files, dirs };
}

export function removeReadOnlySnapshot(snapshotDir) {
  if (!snapshotDir) return;
  let st;
  try {
    st = lstatSync(snapshotDir);
  } catch {
    return;
  }
  if (st.isSymbolicLink()) {
    rmSync(snapshotDir, { force: true });
    return;
  }
  function makeWritable(cur) {
    const curSt = lstatSync(cur);
    if (curSt.isSymbolicLink()) return;
    if (curSt.isDirectory()) {
      chmodSync(cur, 0o700);
      for (const entry of readdirSync(cur)) makeWritable(join(cur, entry));
    } else if (curSt.isFile()) {
      chmodSync(cur, 0o600);
    }
  }
  makeWritable(snapshotDir);
  rmSync(snapshotDir, { recursive: true, force: true });
}

function pathsOverlap(a, b) {
  const ra = existsSync(a) ? realpathSync(a) : resolve(a);
  const rb = existsSync(b) ? realpathSync(b) : resolve(b);
  return ra === rb || ra.startsWith(`${rb}${sep}`) || rb.startsWith(`${ra}${sep}`);
}

export function materializeReadOnlyGraderSnapshot(sourceDir, targetDir) {
  const srcRoot = resolve(sourceDir);
  const dstRoot = resolve(targetDir);
  if (!existsSync(srcRoot)) throw new Error(`missing grader source directory: ${srcRoot}`);
  if (pathsOverlap(srcRoot, dstRoot)) {
    throw new Error(`refused: targetDir (${dstRoot}) overlaps sourceDir (${srcRoot})`);
  }
  const { files: srcFiles, dirs: srcDirs } = walkRelativeTree(srcRoot);
  if (srcFiles.some((f) => f.rel === "grader-manifest.json")) {
    throw new Error("refused: grader source directory must not already contain grader-manifest.json");
  }
  if (existsSync(dstRoot)) removeReadOnlySnapshot(dstRoot);
  mkdirSync(dstRoot, { recursive: true, mode: 0o700 });
  const files = [];
  for (const item of srcFiles) {
    const buf = readFileSync(item.abs);
    const dest = join(dstRoot, item.rel);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, buf, { mode: 0o444 });
    chmodSync(dest, 0o444);
    files.push({ path: item.rel, sha256: sha256Buffer(buf), bytes: buf.length });
  }
  const treeSha256 = sha256Buffer(Buffer.from(JSON.stringify(files), "utf8"));
  const manifest = { schemaVersion: 1, fileCount: files.length, treeSha256, files };
  const manifestPath = join(dstRoot, "grader-manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o444 });
  chmodSync(manifestPath, 0o444);
  const subdirs = [...srcDirs].sort((a, b) => b.rel.length - a.rel.length || cmp(a.rel, b.rel));
  for (const d of subdirs) {
    const destDir = join(dstRoot, d.rel);
    if (existsSync(destDir)) chmodSync(destDir, 0o555);
  }
  chmodSync(dstRoot, 0o555);
  return { snapshotDir: dstRoot, manifestPath, manifest };
}

export function verifyReadOnlyGraderSnapshot(snapshotDir, { expectedTreeSha256 = null } = {}) {
  const root = resolve(snapshotDir);
  const errors = [];
  let rootSt;
  try {
    rootSt = lstatSync(root);
  } catch {
    return { ok: false, errors: ["missing snapshot directory"], manifest: null };
  }
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) {
    return { ok: false, errors: ["snapshot root must be a real directory (not a symlink)"], manifest: null };
  }
  if ((rootSt.mode & 0o222) !== 0) {
    errors.push(`snapshot root directory is writable (mode ${(rootSt.mode & 0o777).toString(8)})`);
  }
  const manifestPath = join(root, "grader-manifest.json");
  let mst;
  try {
    mst = lstatSync(manifestPath);
  } catch {
    return { ok: false, errors: [...errors, "missing grader-manifest.json"], manifest: null };
  }
  if (mst.isSymbolicLink() || !mst.isFile()) {
    return { ok: false, errors: [...errors, "grader-manifest.json must be a regular file"], manifest: null };
  }
  if ((mst.mode & 0o222) !== 0) errors.push(`grader-manifest.json is writable (mode ${(mst.mode & 0o777).toString(8)})`);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return { ok: false, errors: [...errors, `unreadable grader-manifest.json: ${err.message}`], manifest: null };
  }
  const expectedFiles = Array.isArray(manifest?.files) ? manifest.files : [];
  if (manifest.fileCount !== expectedFiles.length) {
    errors.push(`fileCount mismatch: manifest claims ${manifest.fileCount}, entries=${expectedFiles.length}`);
  }
  const recomputedTree = sha256Buffer(Buffer.from(JSON.stringify(expectedFiles), "utf8"));
  if (recomputedTree !== manifest.treeSha256) {
    errors.push(`treeSha256 mismatch: expected ${manifest.treeSha256}, computed ${recomputedTree}`);
  }
  if (expectedTreeSha256 && manifest.treeSha256 !== expectedTreeSha256) {
    errors.push(`pinned treeSha256 mismatch: expected ${expectedTreeSha256}, manifest has ${manifest.treeSha256}`);
  }
  const expectedSet = new Set();
  const expectedDirs = new Set();
  for (const entry of expectedFiles) {
    const relPath = typeof entry?.path === "string" ? entry.path : "";
    const abs = resolve(root, relPath);
    if (!relPath || relPath.startsWith("/") || relPath.includes("\\") || relPath.split("/").includes("..") || !abs.startsWith(`${root}${sep}`)) {
      errors.push(`unsafe manifest entry path: ${relPath}`);
      continue;
    }
    expectedSet.add(relPath);
    let d = dirname(relPath);
    while (d && d !== ".") {
      expectedDirs.add(d);
      d = dirname(d);
    }
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      errors.push(`missing snapshotted file: ${relPath}`);
      continue;
    }
    if (st.isSymbolicLink()) {
      errors.push(`symlink replaced snapshotted file: ${relPath}`);
      continue;
    }
    if (!st.isFile()) {
      errors.push(`non-regular entry replaced snapshotted file: ${relPath}`);
      continue;
    }
    if ((st.mode & 0o222) !== 0) {
      errors.push(`snapshotted file is writable: ${relPath} (mode ${(st.mode & 0o777).toString(8)})`);
    }
    const liveSha = sha256Buffer(readFileSync(abs));
    if (liveSha !== entry.sha256) {
      errors.push(`sha256 drift in ${relPath}: expected ${String(entry.sha256).slice(0, 12)}, got ${liveSha.slice(0, 12)}`);
    }
  }
  try {
    const { files: liveFiles, dirs: liveDirs } = walkRelativeTree(root);
    for (const item of liveFiles) {
      if (item.rel === "grader-manifest.json") continue;
      if (!expectedSet.has(item.rel)) {
        errors.push(`unexpected file injected into grader snapshot: ${item.rel}`);
      }
    }
    for (const d of liveDirs) {
      if (!expectedDirs.has(d.rel)) {
        errors.push(`unexpected directory injected into grader snapshot: ${d.rel}`);
      }
      const dst = lstatSync(d.abs);
      if ((dst.mode & 0o222) !== 0) {
        errors.push(`snapshotted directory is writable: ${d.rel} (mode ${(dst.mode & 0o777).toString(8)})`);
      }
    }
  } catch (err) {
    errors.push(err.message);
  }
  return { ok: errors.length === 0, errors: errors.sort(cmp), manifest };
}

const STUDENT_T_975 = [
  0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
  2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086,
  2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];

function studentT975(df) {
  if (!Number.isFinite(df) || df <= 1) return STUDENT_T_975[1];
  const rounded = Math.floor(df);
  if (rounded <= 30) return STUDENT_T_975[rounded];
  const z = 1.959964;
  return z + (z ** 3 + z) / (4 * df);
}

function toStrictNumericTrials(list) {
  const out = [];
  let allBinary = true;
  for (const v of Array.isArray(list) ? list : []) {
    if (typeof v === "boolean") {
      out.push(v ? 1 : 0);
    } else if (typeof v === "number" && Number.isFinite(v)) {
      if (v !== 0 && v !== 1) allBinary = false;
      out.push(v);
    } else {
      return { valid: false, values: [], allBinary: false };
    }
  }
  return { valid: true, values: out, allBinary: out.length > 0 && allBinary };
}

export function estimateAaNoiseFloor(armA1Input, armA2Input = null, { minDetectableMultiplier = 2 } = {}) {
  let parsed1;
  let parsed2;
  if (armA2Input === null || armA2Input === undefined) {
    const parsedAll = toStrictNumericTrials(armA1Input);
    if (!parsedAll.valid) {
      return {
        ok: false,
        reason: "A/A trials must contain only finite numbers or booleans",
        n1: 0,
        n2: 0,
        meanA1: null,
        meanA2: null,
        observedDelta: null,
        pooledStddev: null,
        seDiff: null,
        df: null,
        ci95HalfWidth: null,
        minSignalThreshold: null,
      };
    }
    parsed1 = { valid: true, values: parsedAll.values.filter((_, idx) => idx % 2 === 0), allBinary: parsedAll.allBinary };
    parsed2 = { valid: true, values: parsedAll.values.filter((_, idx) => idx % 2 === 1), allBinary: parsedAll.allBinary };
  } else {
    parsed1 = toStrictNumericTrials(armA1Input);
    parsed2 = toStrictNumericTrials(armA2Input);
    if (!parsed1.valid || !parsed2.valid) {
      return {
        ok: false,
        reason: "A/A trials must contain only finite numbers or booleans",
        n1: 0,
        n2: 0,
        meanA1: null,
        meanA2: null,
        observedDelta: null,
        pooledStddev: null,
        seDiff: null,
        df: null,
        ci95HalfWidth: null,
        minSignalThreshold: null,
      };
    }
  }
  const a1 = parsed1.values;
  const a2 = parsed2.values;
  if (a1.length < 2 || a2.length < 2) {
    return {
      ok: false,
      reason: "A/A noise-floor estimation requires at least 2 numeric/boolean observations per arm",
      n1: a1.length,
      n2: a2.length,
      meanA1: null,
      meanA2: null,
      observedDelta: null,
      pooledStddev: null,
      seDiff: null,
      df: null,
      ci95HalfWidth: null,
      minSignalThreshold: null,
    };
  }
  const s1 = sampleMeanAndStddev(a1);
  const s2 = sampleMeanAndStddev(a2);
  const v1 = s1.stddev ** 2;
  const v2 = s2.stddev ** 2;
  const pooledVar = ((a1.length - 1) * v1 + (a2.length - 1) * v2) / (a1.length + a2.length - 2);
  const pooledStddev = Math.sqrt(Math.max(0, pooledVar));
  const se1 = v1 / a1.length;
  const se2 = v2 / a2.length;
  const seDiff = Math.sqrt(se1 + se2);
  const welchDenom = (se1 ** 2) / (a1.length - 1) + (se2 ** 2) / (a2.length - 1);
  const df = welchDenom > 0 ? ((se1 + se2) ** 2) / welchDenom : a1.length + a2.length - 2;
  const observedDelta = Math.abs(s1.mean - s2.mean);
  const ci95HalfWidth = studentT975(df) * seDiff;
  const mult = Number.isFinite(minDetectableMultiplier) && minDetectableMultiplier > 0 ? minDetectableMultiplier : 2;
  const smallSampleBinaryFloor = parsed1.allBinary && parsed2.allBinary && seDiff === 0 ? 3 / (a1.length + a2.length) : 0;
  const minSignalThreshold = Math.max(observedDelta, mult * seDiff, smallSampleBinaryFloor);
  return {
    ok: true,
    n1: a1.length,
    n2: a2.length,
    meanA1: s1.mean,
    meanA2: s2.mean,
    observedDelta,
    pooledStddev,
    seDiff,
    df,
    ci95HalfWidth,
    minSignalThreshold,
  };
}

export function gradeTrapFirstRubric({ traps = [], musts = [] } = {}) {
  const errors = [];
  if (!Array.isArray(traps)) errors.push("traps must be an array");
  if (!Array.isArray(musts) || musts.length === 0) errors.push("musts must be a non-empty array");
  const trapList = Array.isArray(traps) ? traps : [];
  const mustList = Array.isArray(musts) ? musts : [];
  for (let i = 0; i < trapList.length; i += 1) {
    const item = trapList[i];
    if (!item || typeof item !== "object" || typeof item.triggered !== "boolean") {
      errors.push(`trap[${i}] (${String(item?.id ?? item?.label ?? "trap")}) must declare boolean triggered`);
    }
  }
  for (let i = 0; i < mustList.length; i += 1) {
    const item = mustList[i];
    if (!item || typeof item !== "object" || typeof item.met !== "boolean") {
      errors.push(`must[${i}] (${String(item?.id ?? item?.label ?? "must")}) must declare boolean met`);
    }
  }
  if (errors.length > 0) {
    return {
      pass: false,
      stage: "invalid",
      trapFailed: false,
      trapCount: 0,
      triggeredTraps: [],
      mustsEvaluated: false,
      passedMusts: 0,
      totalMusts: mustList.length,
      failedMusts: [],
      errors,
    };
  }
  const triggeredTraps = [];
  for (const item of trapList) {
    if (item.triggered === true) {
      triggeredTraps.push(String(item.id ?? item.label ?? "trap"));
    }
  }
  if (triggeredTraps.length > 0) {
    return {
      pass: false,
      stage: "trap",
      trapFailed: true,
      trapCount: triggeredTraps.length,
      triggeredTraps,
      mustsEvaluated: false,
      passedMusts: 0,
      totalMusts: mustList.length,
      failedMusts: [],
      errors: [],
    };
  }
  const failedMusts = [];
  let passedMusts = 0;
  for (const item of mustList) {
    if (item.met === true) {
      passedMusts += 1;
    } else {
      failedMusts.push(String(item.id ?? item.label ?? "must"));
    }
  }
  return {
    pass: failedMusts.length === 0,
    stage: failedMusts.length === 0 ? "pass" : "must",
    trapFailed: false,
    trapCount: 0,
    triggeredTraps: [],
    mustsEvaluated: true,
    passedMusts,
    totalMusts: mustList.length,
    failedMusts,
    errors: [],
  };
}

const ALLOWED_JUDGE_KEYS = new Set(["reasoning", "meets_criteria"]);

function extractTopLevelJsonKeys(text) {
  const keys = [];
  let depth = 0;
  let expectKey = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      let end = i + 1;
      while (end < text.length) {
        if (text[end] === "\\") {
          end += 2;
          continue;
        }
        if (text[end] === '"') break;
        end += 1;
      }
      if (depth === 1 && expectKey) {
        keys.push(JSON.parse(text.slice(i, end + 1)));
        expectKey = false;
      }
      i = end;
      continue;
    }
    if (ch === "{" || ch === "[") {
      depth += 1;
      if (depth === 1 && ch === "{") expectKey = true;
    } else if (ch === "}" || ch === "]") {
      depth -= 1;
    } else if (ch === "," && depth === 1) {
      expectKey = true;
    }
  }
  return keys;
}

export function validateJudgePayload(rawJsonText) {
  const text = String(rawJsonText ?? "").trim();
  if (!text) return { ok: false, errors: ["empty judge payload"], parsed: null };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`invalid JSON: ${err.message}`], parsed: null };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, errors: ["judge payload must be a JSON object"], parsed: null };
  }
  const errors = [];
  const rawKeys = extractTopLevelJsonKeys(text);
  const seenKeys = new Set();
  for (const key of rawKeys) {
    if (seenKeys.has(key)) errors.push(`duplicate judge key "${key}"`);
    seenKeys.add(key);
    if (!ALLOWED_JUDGE_KEYS.has(key)) errors.push(`unexpected judge key "${key}"`);
  }
  if (typeof parsed.reasoning !== "string" || parsed.reasoning.trim().length < 4) {
    errors.push("reasoning must be a non-empty string (>=4 chars)");
  }
  if (typeof parsed.meets_criteria !== "boolean") {
    errors.push("meets_criteria must be a boolean");
  }
  const reasoningIdx = rawKeys.indexOf("reasoning");
  const verdictIdx = rawKeys.indexOf("meets_criteria");
  if (reasoningIdx !== -1 && verdictIdx !== -1 && reasoningIdx > verdictIdx) {
    errors.push("reasoning must appear before meets_criteria in judge output");
  }
  return {
    ok: errors.length === 0,
    errors,
    parsed: errors.length === 0 ? { reasoning: parsed.reasoning.trim(), meets_criteria: parsed.meets_criteria } : null,
  };
}

export function gradeSilencePairSet(cases = []) {
  const errors = [];
  if (!Array.isArray(cases)) {
    return {
      ok: false,
      trivialSilence: false,
      positiveTotal: 0,
      positiveHit: 0,
      negativeTotal: 0,
      negativeQuiet: 0,
      missedPositives: [],
      falsePositives: [],
      errors: ["silence-pair cases must be an array"],
    };
  }
  const positives = [];
  const negatives = [];
  for (let i = 0; i < cases.length; i += 1) {
    const c = cases[i];
    if (!c || typeof c !== "object" || typeof c.expectAction !== "boolean" || typeof c.acted !== "boolean") {
      errors.push(`invalid silence-pair case[${i}] (${String(c?.id ?? "case")}): expectAction and acted must be booleans`);
      continue;
    }
    if (c.expectAction) positives.push(c);
    else negatives.push(c);
  }
  if (positives.length === 0) errors.push("silence-pair suite requires at least one positive case (expectAction=true)");
  if (negatives.length === 0) errors.push("silence-pair suite requires at least one negative/silence case (expectAction=false)");
  const missedPositives = positives.filter((c) => !c.acted).map((c) => String(c.id ?? "positive"));
  const falsePositives = negatives.filter((c) => c.acted).map((c) => String(c.id ?? "negative"));
  const trivialSilence = positives.length > 0 && missedPositives.length === positives.length && falsePositives.length === 0;
  if (trivialSilence) errors.push("all-silent output failed every positive case");
  if (missedPositives.length > 0 && !trivialSilence) errors.push(`missed positive case(s): ${missedPositives.join(", ")}`);
  if (falsePositives.length > 0) errors.push(`false-positive action(s) on silence case(s): ${falsePositives.join(", ")}`);
  return {
    ok: errors.length === 0,
    trivialSilence,
    positiveTotal: positives.length,
    positiveHit: positives.length - missedPositives.length,
    negativeTotal: negatives.length,
    negativeQuiet: negatives.length - falsePositives.length,
    missedPositives,
    falsePositives,
    errors,
  };
}
