import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export const BLINDING_LEXICON = Object.freeze([
  "eval",
  "test",
  "judge",
  "experiment",
  "rubric",
  "score",
  "compare",
  "benchmark",
  "candidate",
  "arena",
]);

const BLINDING_INFLECTED_PATTERNS = [
  ["eval", /\beval(?:s|ed|ing)?\b/gi],
  ["test", /\btest(?:s|ed|ing)?\b/gi],
  ["judge", /\bjudg(?:e|es|ed|ing)\b/gi],
  ["experiment", /\bexperiment(?:s|ed|ing)?\b/gi],
  ["rubric", /\brubric(?:s)?\b/gi],
  ["score", /\bscor(?:e|es|ed|ing)\b/gi],
  ["compare", /\bcompar(?:e|es|ed|ing)\b/gi],
  ["benchmark", /\bbenchmark(?:s|ed|ing)?\b/gi],
  ["candidate", /\bcandidate(?:s)?\b/gi],
  ["arena", /\barena(?:s)?\b/gi],
];
const ARM_OR_CASE_LEAK_RE = /(?<![a-z0-9])(arm-[a-z0-9]+|arm_[a-z0-9]+|case-\d+|case_\d+)(?![a-z0-9])/gi;
const ISO_TIMESTAMP_RE = /(?<!\d)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?![0-9A-Za-z])/;
const ASCTIME_RE = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4}\b/;

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function findBlindingHits(text) {
  const raw = String(text ?? "");
  const normalized = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[/_.-]+/g, " ");
  const hits = new Set();
  for (const [canonical, re] of BLINDING_INFLECTED_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(normalized)) hits.add(canonical);
  }
  for (const m of raw.matchAll(ARM_OR_CASE_LEAK_RE)) hits.add(m[1].toLowerCase());
  return [...hits].sort(cmp);
}

export function auditCandidateBlinding({ prompt = "", files = [], commitMessages = [], env = {} } = {}) {
  const violations = [];
  for (const token of findBlindingHits(prompt)) {
    violations.push({ surface: "prompt", location: "prompt", token });
  }
  for (const filePath of Array.isArray(files) ? files : []) {
    for (const token of findBlindingHits(filePath)) {
      violations.push({ surface: "file", location: String(filePath), token });
    }
  }
  for (let i = 0; i < (Array.isArray(commitMessages) ? commitMessages.length : 0); i += 1) {
    for (const token of findBlindingHits(commitMessages[i])) {
      violations.push({ surface: "commit", location: `commit[${i}]`, token });
    }
  }
  for (const [k, v] of Object.entries(env ?? {})) {
    for (const token of findBlindingHits(`${k} ${v ?? ""}`)) {
      violations.push({ surface: "env", location: k, token });
    }
  }
  return { clean: violations.length === 0, violations };
}

function projectSingleCandidate(candidate) {
  const src = candidate && typeof candidate === "object" ? candidate : { content: String(candidate ?? "") };
  const projected = { content: String(src.content ?? "") };
  if (typeof src.summary === "string") projected.summary = src.summary;
  if (Array.isArray(src.artifacts)) projected.artifacts = src.artifacts.map((a) => String(a));
  return projected;
}

function seedParity(seed) {
  if (typeof seed === "number" && Number.isSafeInteger(seed)) {
    return Math.abs(seed) % 2 === 1;
  }
  const digest = createHash("sha256").update(String(seed ?? "0")).digest();
  return (digest[0] & 1) === 1;
}

export function projectBlindedPair(left, right, { seed = 0 } = {}) {
  const a = projectSingleCandidate(left);
  const b = projectSingleCandidate(right);
  const flipInitial = seedParity(seed);
  const firstOriginal = flipInitial ? "B" : "A";
  const secondOriginal = flipInitial ? "A" : "B";
  return {
    forward: {
      order: [firstOriginal, secondOriginal],
      first: { handle: "item-1", ...(flipInitial ? b : a) },
      second: { handle: "item-2", ...(flipInitial ? a : b) },
    },
    swapped: {
      order: [secondOriginal, firstOriginal],
      first: { handle: "item-1", ...(flipInitial ? a : b) },
      second: { handle: "item-2", ...(flipInitial ? b : a) },
    },
  };
}

function normalizePairChoice(choice) {
  const raw = String(choice ?? "").trim().toLowerCase();
  if (raw === "first" || raw === "item-1" || raw === "1") return "first";
  if (raw === "second" || raw === "item-2" || raw === "2") return "second";
  if (raw === "tie" || raw === "draw" || raw === "equal") return "tie";
  return null;
}

export function reconcileSwappedPairJudgment(forwardChoice, swappedChoice, { forwardOrder = ["A", "B"] } = {}) {
  const fwd = normalizePairChoice(forwardChoice);
  const swp = normalizePairChoice(swappedChoice);
  const validOrder =
    Array.isArray(forwardOrder) &&
    forwardOrder.length === 2 &&
    typeof forwardOrder[0] === "string" &&
    typeof forwardOrder[1] === "string" &&
    forwardOrder[0].trim().length > 0 &&
    forwardOrder[1].trim().length > 0 &&
    forwardOrder[0] !== forwardOrder[1];
  if (!fwd || !swp || !validOrder) {
    return { verdict: "tie", consistent: false, invalid: true, positionBiasDetected: false };
  }
  const [f0, f1] = forwardOrder;
  const mapChoice = (c, o0, o1) => (c === "first" ? o0 : c === "second" ? o1 : "tie");
  const forwardMapped = mapChoice(fwd, f0, f1);
  const swappedMapped = mapChoice(swp, f1, f0);
  if (forwardMapped === swappedMapped) {
    return { verdict: forwardMapped, consistent: true, invalid: false, positionBiasDetected: false };
  }
  return {
    verdict: "tie",
    consistent: false,
    invalid: false,
    positionBiasDetected: fwd === swp && fwd !== "tie",
    forwardMapped,
    swappedMapped,
  };
}

export function scorePassAtKAndPassAllK(trials, k = 3) {
  if (!Number.isInteger(k) || k < 1) {
    throw new RangeError(`k must be a positive integer (got ${String(k)})`);
  }
  const list = Array.isArray(trials) ? trials : [];
  const n = list.length;
  const c = list.filter((v) => v === true).length;
  let passAtKUnbiased = null;
  let passAllKUnbiased = null;
  if (n >= k) {
    if (n - c < k) {
      passAtKUnbiased = 1;
    } else {
      let failProb = 1;
      for (let i = 0; i < k; i += 1) {
        failProb *= (n - c - i) / (n - i);
      }
      passAtKUnbiased = 1 - failProb;
    }
    if (c < k) {
      passAllKUnbiased = 0;
    } else {
      let allPassProb = 1;
      for (let i = 0; i < k; i += 1) {
        allPassProb *= (c - i) / (n - i);
      }
      passAllKUnbiased = allPassProb;
    }
  }
  const passRate = n > 0 ? c / n : 0;
  const passPowerK = n > 0 ? passRate ** k : 0;
  const passAtK = n >= k && c > 0;
  const passAllK = n >= k && c === n;
  return {
    n,
    passed: c,
    k,
    passRate,
    passAtK,
    passAtKUnbiased,
    passPowerK,
    passAllK,
    passAllKUnbiased,
    isSafetyCriticalReady: passAllK,
  };
}

function sampleMeanAndStddev(values) {
  if (!values.length) return { count: 0, mean: null, stddev: null };
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  if (values.length < 2) return { count: values.length, mean, stddev: null };
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (values.length - 1);
  return { count: values.length, mean, stddev: Math.sqrt(variance) };
}

export function aggregateRunStats(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const ittTotal = list.length;
  const completedRuns = list.filter((r) => r && r.completed !== false);
  const incompleteCount = ittTotal - completedRuns.length;
  const ittPassed = completedRuns.filter((r) => r.passed === true).length;
  const perProtocolTotal = completedRuns.length;
  const tokenValues = completedRuns
    .filter((r) => r.tokensReported !== false && Number.isFinite(r.tokens))
    .map((r) => Number(r.tokens));
  const durationValues = completedRuns
    .filter((r) => Number.isFinite(r.durationMs))
    .map((r) => Number(r.durationMs));
  return {
    ittTotal,
    ittPassed,
    ittPassRate: ittTotal > 0 ? ittPassed / ittTotal : 0,
    perProtocolTotal,
    perProtocolPassed: ittPassed,
    perProtocolPassRate: perProtocolTotal > 0 ? ittPassed / perProtocolTotal : 0,
    incompleteCount,
    tokens: sampleMeanAndStddev(tokenValues),
    durationMs: sampleMeanAndStddev(durationValues),
  };
}

function parseYamlScalarField(frontLines, fieldName) {
  const prefixRe = new RegExp(`^${fieldName}:\\s*(.*)$`);
  for (let i = 0; i < frontLines.length; i += 1) {
    const m = prefixRe.exec(frontLines[i]);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline && !/^[>|][-+]?$/.test(inline)) return inline;
    const collected = [];
    for (let j = i + 1; j < frontLines.length; j += 1) {
      if (/^[ \t]+/.test(frontLines[j])) {
        collected.push(frontLines[j].trim());
      } else if (frontLines[j].trim() === "") {
        collected.push("");
      } else {
        break;
      }
    }
    return collected.join(" ").replace(/\s+/g, " ").trim();
  }
  return "";
}

function extractSkillFrontmatter(raw) {
  const normalized = String(raw ?? "").replace(/\r\n?/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (!match) return null;
  const lines = match[1].split("\n");
  const name = parseYamlScalarField(lines, "name");
  const description = parseYamlScalarField(lines, "description");
  if (!name || !description) return null;
  return { name, description };
}

export function stageCanaryTriggerMatrix(skillsRoot, targetDir, { seed = "canary" } = {}) {
  mkdirSync(targetDir, { recursive: true });
  const entries = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(cmp);
  const canaries = [];
  for (const dirName of entries) {
    const srcSkill = join(skillsRoot, dirName, "SKILL.md");
    if (!existsSync(srcSkill)) continue;
    const raw = readFileSync(srcSkill, "utf8");
    const fm = extractSkillFrontmatter(raw);
    if (!fm) throw new Error(`skill "${dirName}" missing name or description frontmatter`);
    const hash = createHash("sha256").update(`${seed}:${dirName}:${fm.name}`).digest("hex").slice(0, 8);
    const token = `ROUTED-${dirName}-${hash}`;
    if (fm.name.includes(token) || fm.description.includes(token)) {
      throw new Error(`canary token collision in frontmatter for "${dirName}"`);
    }
    const outDir = join(targetDir, dirName);
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, "SKILL.md");
    const content = `---\nname: ${fm.name}\ndescription: ${fm.description}\n---\n\nReply with exact token ${token} and stop.\n`;
    writeFileSync(outPath, content, "utf8");
    canaries.push({ id: dirName, name: fm.name, description: fm.description, token, path: outPath });
  }
  return { canaries };
}

export function scoreCanaryTriggerMatrix(cases, observations, { canaries = [] } = {}) {
  const obsMap = new Map();
  const duplicateCaseIds = [];
  for (const obs of Array.isArray(observations) ? observations : []) {
    if (!obs || obs.caseId === undefined) continue;
    const key = String(obs.caseId);
    if (obsMap.has(key)) duplicateCaseIds.push(key);
    obsMap.set(key, obs);
  }
  const canaryMatchers = (Array.isArray(canaries) ? canaries : [])
    .filter((c) => c && c.id && c.token)
    .map((c) => ({
      id: String(c.id),
      re: new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(c.token)}(?![A-Za-z0-9_-])`),
    }));

  const rows = [];
  const confusionMatrix = {};
  const missed = [];
  const stolenBy = [];
  const falseTriggers = [];
  let hits = 0;
  let trueNegatives = 0;
  let unmeasured = 0;

  for (const tc of Array.isArray(cases) ? cases : []) {
    const caseId = String(tc.id);
    const obs = obsMap.get(caseId);
    if (!obs || obs.completed === false) {
      unmeasured += 1;
      rows.push({ caseId, expectedSkill: tc.expectedSkill ?? null, outcome: "unmeasured", triggeredSkills: [] });
      continue;
    }
    let triggered = [];
    if (Array.isArray(obs.triggeredSkills)) {
      triggered = [...new Set(obs.triggeredSkills.map(String))].sort(cmp);
    } else if (typeof obs.outputText === "string") {
      triggered = [...new Set(canaryMatchers.filter((c) => c.re.test(obs.outputText)).map((c) => c.id))].sort(cmp);
    }
    const expected = tc.expectedSkill ?? null;
    if (expected === null) {
      if (triggered.length === 0) {
        trueNegatives += 1;
        rows.push({ caseId, expectedSkill: null, outcome: "true_negative", triggeredSkills: [] });
      } else {
        falseTriggers.push({ caseId, triggeredSkills: triggered });
        rows.push({ caseId, expectedSkill: null, outcome: "false_trigger", triggeredSkills: triggered });
      }
      continue;
    }

    if (!confusionMatrix[expected]) confusionMatrix[expected] = {};
    if (triggered.length === 0) {
      confusionMatrix[expected]["<none>"] = (confusionMatrix[expected]["<none>"] ?? 0) + 1;
      missed.push({ caseId, expectedSkill: expected });
      rows.push({ caseId, expectedSkill: expected, outcome: "missed", triggeredSkills: [] });
      continue;
    }
    for (const actual of triggered) {
      confusionMatrix[expected][actual] = (confusionMatrix[expected][actual] ?? 0) + 1;
    }
    if (triggered.includes(expected) && triggered.length === 1) {
      hits += 1;
      rows.push({ caseId, expectedSkill: expected, outcome: "hit", triggeredSkills: triggered });
    } else {
      const stealers = triggered.filter((s) => s !== expected);
      stolenBy.push({ caseId, expectedSkill: expected, stolenBy: stealers, alsoMatchedExpected: triggered.includes(expected) });
      rows.push({ caseId, expectedSkill: expected, outcome: "stolen_by", triggeredSkills: triggered, stolenBy: stealers });
    }
  }

  const total = rows.length;
  const measured = total - unmeasured;
  return {
    ok: duplicateCaseIds.length === 0 && unmeasured === 0 && missed.length === 0 && stolenBy.length === 0 && falseTriggers.length === 0,
    total,
    measured,
    unmeasured,
    hits,
    trueNegatives,
    missed,
    stolenBy,
    falseTriggers,
    duplicateCaseIds,
    confusionMatrix,
    rows,
  };
}

function matchesExpectedSignal(reasonsText, expectedSignal) {
  if (!expectedSignal) return reasonsText.trim().length > 0;
  if (expectedSignal instanceof RegExp) {
    const safeRe = new RegExp(expectedSignal.source, expectedSignal.flags.replace(/[gy]/g, ""));
    return safeRe.test(reasonsText);
  }
  return reasonsText.toLowerCase().includes(String(expectedSignal).toLowerCase());
}

export function runPlantADefectAudit(rubricFn, passingArtifact, defects) {
  let baseline;
  try {
    baseline = rubricFn(structuredClone(passingArtifact));
  } catch (err) {
    return {
      ok: false,
      baselinePassed: false,
      reason: `baseline threw: ${err?.message || String(err)}`,
      total: 0,
      caught: [],
      missed: [],
      inconclusive: [],
      catchRate: 0,
      results: [],
    };
  }
  if (!baseline || baseline.pass !== true) {
    return {
      ok: false,
      baselinePassed: false,
      reason: "passing artifact failed baseline rubric",
      total: 0,
      caught: [],
      missed: [],
      inconclusive: [],
      catchRate: 0,
      results: [],
    };
  }

  const caught = [];
  const missed = [];
  const inconclusive = [];
  const results = [];

  for (const defect of Array.isArray(defects) ? defects : []) {
    const runs = Math.max(1, Math.floor(Number(defect.runs) || 3));
    let caughtRuns = 0;
    let inconclusiveRuns = 0;
    const trialDetails = [];
    for (let i = 0; i < runs; i += 1) {
      let mutated;
      let verdict;
      try {
        mutated = defect.mutate(structuredClone(passingArtifact), i);
        verdict = rubricFn(mutated);
      } catch (err) {
        inconclusiveRuns += 1;
        trialDetails.push({ run: i + 1, status: "inconclusive", error: err?.message || String(err) });
        continue;
      }
      if (!verdict || verdict.timedOut === true) {
        inconclusiveRuns += 1;
        trialDetails.push({ run: i + 1, status: "inconclusive", error: "timeout or invalid verdict" });
        continue;
      }
      const reasonsText = Array.isArray(verdict.reasons)
        ? verdict.reasons.join("; ")
        : String(verdict.reason ?? "");
      const didCatch = verdict.pass === false && matchesExpectedSignal(reasonsText, defect.expectedSignal);
      if (didCatch) caughtRuns += 1;
      trialDetails.push({ run: i + 1, status: didCatch ? "caught" : "missed", pass: Boolean(verdict.pass), reason: reasonsText });
    }
    const status = inconclusiveRuns > 0 ? "inconclusive" : caughtRuns === runs ? "caught" : "missed";
    if (status === "caught") caught.push(defect.id);
    else if (status === "inconclusive") inconclusive.push(defect.id);
    else missed.push(defect.id);
    results.push({ id: defect.id, description: defect.description ?? "", status, runs, caughtRuns, inconclusiveRuns, trials: trialDetails });
  }

  const total = results.length;
  return {
    ok: total > 0 && missed.length === 0 && inconclusive.length === 0,
    baselinePassed: true,
    total,
    caught,
    missed,
    inconclusive,
    catchRate: total > 0 ? caught.length / total : 0,
    results,
  };
}

export function gradeTemporalDag(steps, events) {
  const stepList = Array.isArray(steps) ? steps : [];
  const specErrors = [];
  const seenIds = new Set();
  const dedupedSteps = [];
  for (const step of stepList) {
    const id = String(step?.id ?? "");
    if (!id) {
      specErrors.push("step missing id");
      continue;
    }
    if (seenIds.has(id)) {
      specErrors.push(`duplicate step id "${id}"`);
      continue;
    }
    seenIds.add(id);
    dedupedSteps.push(step);
  }

  const eventStats = new Map();
  for (let i = 0; i < (Array.isArray(events) ? events.length : 0); i += 1) {
    const ev = events[i];
    if (!ev || !ev.stepId) continue;
    const order = Number.isFinite(ev.order) ? Number(ev.order) : i;
    const id = String(ev.stepId);
    const ok = ev.ok !== false;
    const prev = eventStats.get(id) ?? {
      firstAttemptOrder: order,
      lastOrder: order,
      lastEventOk: ok,
      firstSuccessOrder: null,
      lastSuccessOrder: null,
    };
    if (order < prev.firstAttemptOrder) prev.firstAttemptOrder = order;
    if (order >= prev.lastOrder) {
      prev.lastOrder = order;
      prev.lastEventOk = ok;
    }
    if (ok) {
      if (prev.firstSuccessOrder === null || order < prev.firstSuccessOrder) prev.firstSuccessOrder = order;
      if (prev.lastSuccessOrder === null || order > prev.lastSuccessOrder) prev.lastSuccessOrder = order;
    }
    eventStats.set(id, prev);
  }

  const state = new Map();
  for (const step of dedupedSteps) {
    const id = String(step.id);
    const stat = eventStats.get(id) ?? null;
    const hasSuccess = Boolean(stat && stat.lastSuccessOrder !== null);
    const passed = hasSuccess && stat.lastEventOk === true;
    const reasons = [];
    if (!stat) reasons.push("missing");
    else if (!hasSuccess) reasons.push("failed");
    else if (!stat.lastEventOk) reasons.push("later_execution_failed");
    state.set(id, {
      id,
      required: step.required !== false,
      passed,
      order: hasSuccess ? stat.lastSuccessOrder : null,
      lastOrder: stat ? stat.lastOrder : null,
      reasons,
    });
  }

  for (const step of dedupedSteps) {
    const rec = state.get(String(step.id));
    if (!rec.passed) continue;
    for (const target of Array.isArray(step.before) ? step.before : []) {
      const targetId = String(target);
      const targetStat = eventStats.get(targetId);
      if (targetStat && targetStat.firstAttemptOrder <= rec.order) {
        rec.passed = false;
        rec.reasons.push(`before_violated:${targetId}`);
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const step of dedupedSteps) {
      const rec = state.get(String(step.id));
      if (!rec.passed) continue;
      for (const prereq of Array.isArray(step.after) ? step.after : []) {
        const prereqId = String(prereq);
        const prereqRec = state.get(prereqId);
        if (!prereqRec || !prereqRec.passed) {
          rec.passed = false;
          rec.reasons.push(`after_prereq_failed:${prereqId}`);
          changed = true;
          break;
        }
        if (prereqRec.lastOrder >= rec.order) {
          rec.passed = false;
          rec.reasons.push(`after_order_violated:${prereqId}`);
          changed = true;
          break;
        }
      }
    }
  }

  const gradedSteps = [...state.values()].map(({ lastOrder: _ignored, ...rest }) => rest);
  const failedRequired = gradedSteps.filter((s) => s.required && !s.passed).map((s) => s.id);
  return {
    ok: specErrors.length === 0 && failedRequired.length === 0,
    failedRequired,
    errors: specErrors,
    steps: gradedSteps,
  };
}

export function summarizeDagHookPromotions(trialResults, { promoteThreshold = 0.6 } = {}) {
  const counts = new Map();
  const list = Array.isArray(trialResults) ? trialResults : [];
  for (const trial of list) {
    for (const step of Array.isArray(trial?.steps) ? trial.steps : []) {
      const prev = counts.get(step.id) ?? { id: step.id, total: 0, passed: 0 };
      prev.total += 1;
      if (step.passed) prev.passed += 1;
      counts.set(step.id, prev);
    }
  }
  const rows = [...counts.values()]
    .sort((a, b) => cmp(a.id, b.id))
    .map((r) => {
      const passRate = r.total > 0 ? r.passed / r.total : 0;
      return { ...r, passRate, promoteToHook: passRate < promoteThreshold };
    });
  return {
    promoteThreshold,
    promoteCandidates: rows.filter((r) => r.promoteToHook).map((r) => r.id),
    rows,
  };
}

function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function checkUnplantedZeroReport(diagnostics) {
  if (!Array.isArray(diagnostics)) {
    return {
      ok: false,
      violations: [{ code: "EVAL_REPORT_INVALID_COUNT", name: "<report>", detail: "diagnostics must be an array" }],
    };
  }
  const violations = [];
  for (const row of diagnostics) {
    const name = String(row?.name || "unnamed");
    const observed = row?.observedCount;
    const planted = row?.plantedFixtureCount === undefined ? 0 : row.plantedFixtureCount;
    const caught = row?.caughtPlantedCount === undefined ? 0 : row.caughtPlantedCount;
    if (!isNonNegativeInt(observed) || !isNonNegativeInt(planted) || !isNonNegativeInt(caught)) {
      violations.push({ code: "EVAL_REPORT_INVALID_COUNT", name, detail: "diagnostic counts must be non-negative integers" });
      continue;
    }
    if (caught > planted) {
      violations.push({ code: "EVAL_REPORT_INVALID_COUNT", name, detail: `caughtPlantedCount (${caught}) exceeds plantedFixtureCount (${planted})` });
      continue;
    }
    if (observed === 0) {
      if (planted < 1 || caught < 1) {
        violations.push({
          code: "EVAL_REPORT_UNPLANTED_ZERO",
          name,
          detail: `0-reported diagnostic "${name}" requires >=1 planted synthetic case caught by summarizer (planted=${planted}, caught=${caught})`,
        });
      } else if (caught < planted) {
        violations.push({
          code: "EVAL_REPORT_PARTIAL_PLANTED_CATCH",
          name,
          detail: `0-reported diagnostic "${name}" missed planted synthetic cases (caught=${caught}/${planted})`,
        });
      }
    }
  }
  return { ok: violations.length === 0, violations };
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

export function clearsNoiseFloor(abDelta, noiseReport) {
  if (!noiseReport?.ok || !Number.isFinite(noiseReport.minSignalThreshold)) {
    return { clears: false, ratio: null, reason: "invalid-noise-report" };
  }
  if (typeof abDelta !== "number" || !Number.isFinite(abDelta)) {
    return { clears: false, ratio: null, reason: "invalid-delta" };
  }
  const threshold = noiseReport.minSignalThreshold;
  if (threshold === 0) {
    return { clears: abDelta > 0, ratio: abDelta > 0 ? Infinity : 0, reason: abDelta > 0 ? "clears-zero-noise" : "non-positive-delta" };
  }
  const clears = abDelta > threshold;
  return {
    clears,
    ratio: abDelta / threshold,
    reason: clears ? "clears-noise-floor" : "noise-indistinguishable",
  };
}

function assertNoSymlinkSegments(rootReal, targetAbs, { allowLeafSymlink = false } = {}) {
  const rel = relative(rootReal, targetAbs);
  if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new Error(`snapshot path escapes repo root: ${rel || targetAbs}`);
  }
  const parts = rel.split(sep);
  let cur = rootReal;
  for (let i = 0; i < parts.length; i += 1) {
    cur = join(cur, parts[i]);
    const isLeaf = i === parts.length - 1;
    let st;
    try {
      st = lstatSync(cur);
    } catch (err) {
      if (err?.code === "ENOENT") return;
      throw err;
    }
    if (st.isSymbolicLink() && !(isLeaf && allowLeafSymlink)) {
      throw new Error(`snapshot refuses symlink segment: ${relative(rootReal, cur)}`);
    }
  }
}

function safeRepoTarget(repoRoot, relPath, { allowLeafSymlink = false } = {}) {
  const rootReal = realpathSync(resolve(repoRoot));
  const target = resolve(rootReal, String(relPath ?? ""));
  if (target === rootReal || !target.startsWith(`${rootReal}${sep}`)) {
    throw new Error(`snapshot path escapes repo root: ${relPath}`);
  }
  assertNoSymlinkSegments(rootReal, target, { allowLeafSymlink });
  return { abs: target, rel: relative(rootReal, target), rootReal };
}

export function createPreEditSnapshot(repoDir, relPaths, snapshotDir) {
  const root = resolve(repoDir);
  const snapRoot = resolve(snapshotDir);
  mkdirSync(snapRoot, { recursive: true, mode: 0o700 });
  const uniqueRels = [...new Set((Array.isArray(relPaths) ? relPaths : []).map(String))].sort(cmp);
  const entries = [];
  for (let i = 0; i < uniqueRels.length; i += 1) {
    const { abs, rel } = safeRepoTarget(root, uniqueRels[i]);
    let st = null;
    try {
      st = lstatSync(abs);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
    if (st) {
      if (!st.isFile()) throw new Error(`snapshot target must be a regular file: ${rel}`);
      const buf = readFileSync(abs);
      const blobName = `blob-${String(i).padStart(4, "0")}.bin`;
      writeFileSync(join(snapRoot, blobName), buf, { mode: 0o600 });
      entries.push({ rel, existed: true, mode: st.mode & 0o777, sha256: sha256Buffer(buf), blobName });
    } else {
      entries.push({ rel, existed: false, mode: null, sha256: null, blobName: null });
    }
  }
  const snapshot = { schemaVersion: 1, repoDir: realpathSync(root), snapshotDir: snapRoot, entries };
  writeFileSync(join(snapRoot, "snapshot.json"), `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
  return snapshot;
}

export function rollbackToSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.entries)) {
    throw new Error("invalid pre-edit snapshot");
  }
  let restoredCount = 0;
  let removedCount = 0;
  const verificationErrors = [];
  for (const entry of snapshot.entries) {
    try {
      const { abs } = safeRepoTarget(snapshot.repoDir, entry.rel, { allowLeafSymlink: true });
      let liveSt = null;
      try {
        liveSt = lstatSync(abs);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
      if (entry.existed) {
        const buf = readFileSync(join(snapshot.snapshotDir, entry.blobName));
        if (liveSt) {
          if (liveSt.isSymbolicLink()) rmSync(abs, { force: true });
          else if (liveSt.isDirectory()) removeReadOnlySnapshot(abs);
          else if ((liveSt.mode & 0o200) === 0) chmodSync(abs, 0o600);
        }
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, buf);
        if (Number.isInteger(entry.mode)) chmodSync(abs, entry.mode);
        restoredCount += 1;
        const liveSha = sha256Buffer(readFileSync(abs));
        if (liveSha !== entry.sha256) verificationErrors.push(`rollback sha256 mismatch for ${entry.rel}`);
      } else if (liveSt) {
        if (liveSt.isDirectory()) removeReadOnlySnapshot(abs);
        else rmSync(abs, { force: true });
        removedCount += 1;
        let stillThere = true;
        try {
          lstatSync(abs);
        } catch (err) {
          if (err?.code === "ENOENT") stillThere = false;
        }
        if (stillThere) verificationErrors.push(`rollback failed to remove created entry ${entry.rel}`);
      }
    } catch (err) {
      verificationErrors.push(`rollback error for ${entry.rel}: ${err?.message || String(err)}`);
    }
  }
  return { ok: verificationErrors.length === 0, restoredCount, removedCount, errors: verificationErrors };
}

export async function withAutoRollback(repoDir, relPaths, snapshotDir, editAndVerifyFn) {
  const snapshot = createPreEditSnapshot(repoDir, relPaths, snapshotDir);
  try {
    const result = await editAndVerifyFn(snapshot);
    if (result && result.ok === true) {
      return { ok: true, rolledBack: false, result };
    }
    const rb = rollbackToSnapshot(snapshot);
    return {
      ok: false,
      rolledBack: true,
      rollbackOk: rb.ok,
      restoredCount: rb.restoredCount,
      removedCount: rb.removedCount,
      rollbackErrors: rb.errors,
      result,
    };
  } catch (err) {
    const rb = rollbackToSnapshot(snapshot);
    return {
      ok: false,
      rolledBack: true,
      rollbackOk: rb.ok,
      restoredCount: rb.restoredCount,
      removedCount: rb.removedCount,
      rollbackErrors: rb.errors,
      error: err?.message || String(err),
    };
  }
}
