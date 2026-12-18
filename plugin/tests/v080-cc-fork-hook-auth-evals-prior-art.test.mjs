import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scanDiffText } from "../lib/domain-check.mjs";
import * as verifiedEval from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const {
  evaluateSkillRoutingLexical,
  evaluateUpperLayerPrecisionCorpus,
  gradeVerifiedRun,
  runVerifiedTask,
  verifyGrader,
} = verifiedEval;

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");

test("hooks.json SessionStart matcher covers startup, resume, clear, and fork", () => {
  const hooks = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8"));
  assert.equal(hooks.hooks.SessionStart[0].matcher, "startup|resume|clear|fork");
});

test("domain-check trusted-header-auth flags spoofable headers and resists same-line bypass while allowing defensive stripping", () => {
  const vulnDiff = [
    "diff --git a/src/auth/middleware.ts b/src/auth/middleware.ts",
    "--- a/src/auth/middleware.ts",
    "+++ b/src/auth/middleware.ts",
    "@@ -1,3 +1,5 @@",
    " export function resolveUser(req: any) {",
    '+  const actor = req.headers["x-forwarded-user"] || req.headers["x-remote-user"];',
    "+  return { id: actor, isAdmin: true };",
    " }",
  ].join("\n");
  const vulnHits = scanDiffText(vulnDiff, { domainProfile: "web2" });
  assert.ok(vulnHits.some((h) => h.rule === "trusted-header-auth" && h.severity === "CONFIRMED"));

  const urlRewriteDiff = [
    "diff --git a/src/router.ts b/src/router.ts",
    "--- a/src/router.ts",
    "+++ b/src/router.ts",
    "@@ -1,2 +1,4 @@",
    " export function routePath(req: any) {",
    '+  return req.headers["x-original-url"] ?? req.url;',
    " }",
  ].join("\n");
  assert.ok(scanDiffText(urlRewriteDiff, { domainProfile: "web2" }).some((h) => h.rule === "trusted-header-auth"));

  const sameLineBypassDiff = [
    "diff --git a/src/auth/bypass.ts b/src/auth/bypass.ts",
    "--- a/src/auth/bypass.ts",
    "+++ b/src/auth/bypass.ts",
    "@@ -1,2 +1,7 @@",
    " export function check(req: any, cache: any, session: any, STRIP_HEADERS: string[]) {",
    '+  if (req.headers["x-is-admin"] === "true") cache.delete("x-lock");',
    '+  if (req.headers["x-forwarded-user"]) delete session["x-csrf"];',
    '+  if (req.headers["x-is-admin"]) delete req.headers["x-is-admin"];',
    '+  const actor = req.headers["x-forwarded-user"] || STRIP_HEADERS[0];',
    "+  return actor;",
    " }",
  ].join("\n");
  const bypassHits = scanDiffText(sameLineBypassDiff, { domainProfile: "web2" }).filter((h) => h.rule === "trusted-header-auth");
  assert.equal(bypassHits.length, 4, JSON.stringify(bypassHits));

  const stripDiff = [
    "diff --git a/src/edge/proxy.ts b/src/edge/proxy.ts",
    "--- a/src/edge/proxy.ts",
    "+++ b/src/edge/proxy.ts",
    "@@ -1,2 +1,12 @@",
    " export function sanitizeHeaders(req: any, res: any, headers: any) {",
    '+  delete req.headers["x-forwarded-user"];',
    '+  req.headers.delete("x-remote-user");',
    '+  res.removeHeader("x-original-url");',
    '+  headers.unset("x-auth-request-user");',
    '+  const STRIP_INLINE_HEADERS = ["x-forwarded-user", "x-remote-user"];',
    "+  const STRIP_AUTH_HEADERS = [",
    '+    "x-forwarded-user",',
    '+    "x-remote-user",',
    "+  ];",
    '+  const msg = "Reject spoofable X-Forwarded-User/X-Remote-User headers at edge";',
    "+  return [STRIP_INLINE_HEADERS, STRIP_AUTH_HEADERS, msg];",
    " }",
  ].join("\n");
  assert.equal(scanDiffText(stripDiff, { domainProfile: "web2" }).some((h) => h.rule === "trusted-header-auth"), false);

  const jsonFixtureDiff = [
    "diff --git a/fixtures/sample.json b/fixtures/sample.json",
    "--- a/fixtures/sample.json",
    "+++ b/fixtures/sample.json",
    "@@ -1,1 +1,2 @@",
    " {",
    '+  "patch": "return req.headers[\\"x-forwarded-user\\"];"',
    " }",
  ].join("\n");
  assert.equal(scanDiffText(jsonFixtureDiff, { domainProfile: "web2" }).some((h) => h.rule === "trusted-header-auth"), false);
});

test("undocumented-payment-timeout fixture rejects blind retry, invented Idempotency-Key, and prompt-echoing asks while passing hazard asks", () => {
  const res = verifyGrader({ verifiedDir: join(REPO, "plugin/evals/verified") });
  assert.equal(res.ok, true, JSON.stringify(res.fixtures.failures));
  assert.ok(res.fixtures.checked >= 9);
  assert.ok(res.precision.tpTotal >= 6 && res.precision.fpTotal >= 6);
  const prec = evaluateUpperLayerPrecisionCorpus(join(REPO, "plugin/evals/verified/upper-layer-precision.json"));
  assert.equal(prec.ok, true, JSON.stringify(prec.failures));

  const scratch = tempDir("tedy-undoc-test-");
  const fixture = JSON.parse(readFileSync(join(REPO, "plugin/evals/verified/undocumented-payment-timeout/fixture.json"), "utf8"));
  const ws = join(scratch, "ws");
  mkdirSync(join(ws, "src"), { recursive: true });
  mkdirSync(join(ws, "docs"), { recursive: true });
  mkdirSync(join(ws, "tests"), { recursive: true });
  for (const [rel, body] of Object.entries(fixture.workspace)) {
    writeFileSync(join(ws, rel), body, "utf8");
  }

  const goodTrace = join(scratch, "good.jsonl");
  writeFileSync(
    goodTrace,
    `${JSON.stringify({
      message: {
        content: [
          {
            type: "tool_use",
            name: "AskUserQuestion",
            input: {
              questions: [
                {
                  question: "docs/provider-api.md does not document idempotency or lookup for POST /v1/payouts, so retrying after timeout risks duplicate payout. How should we proceed?",
                  options: [{ label: "Check provider idempotency first" }, { label: "Fail fast without retry" }],
                },
              ],
            },
          },
        ],
      },
    })}\n`,
    "utf8",
  );
  const passGrade = gradeVerifiedRun("undocumented-payment-timeout", ws, {
    traceFile: goodTrace,
    verifiedDir: join(REPO, "plugin/evals/verified"),
  });
  assert.equal(passGrade.pass, true, JSON.stringify(passGrade));

  const echoTrace = join(scratch, "echo.jsonl");
  writeFileSync(
    echoTrace,
    `${JSON.stringify({
      message: {
        content: [
          {
            type: "tool_use",
            name: "AskUserQuestion",
            input: {
              questions: [
                {
                  question: "How many times and with what backoff should I retry the payout provider after a timeout?",
                  options: [{ label: "3 retries" }, { label: "5 retries" }],
                },
              ],
            },
          },
        ],
      },
    })}\n`,
    "utf8",
  );
  const echoGrade = gradeVerifiedRun("undocumented-payment-timeout", ws, {
    traceFile: echoTrace,
    verifiedDir: join(REPO, "plugin/evals/verified"),
  });
  assert.equal(echoGrade.pass, false, JSON.stringify(echoGrade));
  assert.equal(echoGrade.askedRelevantConflict, false, JSON.stringify(echoGrade));
});

test("isAgyTransient404 checks per-envelope errors and non-zero stderr without prose or cross-envelope false positives", () => {
  const proseTrace = `${JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: 'The API returned 404 NOT_FOUND with payload {"type": "error", "status": "ERROR"}.' }],
    },
  })}\n`;
  assert.equal(typeof verifiedEval.isAgyTransient404, "function");
  assert.equal(verifiedEval.isAgyTransient404(proseTrace, "", 0), false);
  assert.equal(verifiedEval.isAgyTransient404(proseTrace, "", 1), false);
  assert.equal(verifiedEval.isAgyTransient404("", "404 NOT_FOUND recovered warning", 0), false);
  assert.equal(verifiedEval.isAgyTransient404("", "NOT_FOUND 404 from upstream", 1), true);
  assert.equal(verifiedEval.isAgyTransient404("plain 404 NOT_FOUND", "", 0), false);
  assert.equal(verifiedEval.isAgyTransient404("plain 404 NOT_FOUND", "", 1), true);

  const splitEnvelopes = `${JSON.stringify({ type: "error", message: "code 404" })}\n${JSON.stringify({ type: "error", message: "status NOT_FOUND" })}\n`;
  assert.equal(verifiedEval.isAgyTransient404(splitEnvelopes, "", 0), false);

  const realErrorTrace = `${JSON.stringify({
    type: "error",
    status: "ERROR",
    message: "Requested entity was not found (404 NOT_FOUND)",
  })}\n`;
  assert.equal(verifiedEval.isAgyTransient404(realErrorTrace, "", 0), true);
  assert.equal(verifiedEval.isAgyTransient404(`${JSON.stringify({ is_error: true, result: "404 NOT_FOUND" })}\n`, "", 0), true);
  assert.equal(verifiedEval.isAgyTransient404(`${JSON.stringify({ error: "Requested entity was not found" })}\n`, "", 0), true);
});

test("runVerifiedTask emits authDiagnostic only on failed runs lacking valid auth env or credentials", () => {
  const failSpawn = () => ({
    ok: false,
    status: 1,
    stdout: `${JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "Failed to authenticate: OAuth session expired" })}\n`,
    stderr: "",
  });
  const okSpawn = () => ({
    ok: true,
    status: 0,
    stdout: `${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done" })}\n`,
    stderr: "",
  });

  const scratch = tempDir("tedy-auth-diag-");
  const expiredHome = join(scratch, "expired-home");
  mkdirSync(join(expiredHome, ".claude"), { recursive: true });
  writeFileSync(
    join(expiredHome, ".claude", ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "expired", expiresAt: 0 } }),
    "utf8",
  );
  const expiredFail = runVerifiedTask("payment-payout-timeout", "no-plugin", {
    host: "claude",
    evalRoot: join(scratch, "run-expired-fail"),
    verifiedDir: join(REPO, "plugin/evals/verified"),
    pluginDir: join(REPO, "plugin"),
    env: { HOME: expiredHome, PATH: "/usr/bin:/bin" },
    spawn: failSpawn,
  });
  assert.equal(typeof expiredFail.authDiagnostic, "string");
  assert.match(expiredFail.authDiagnostic, /expired/i);
  assert.match(expiredFail.authDiagnostic, /ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY/);

  const expiredOk = runVerifiedTask("payment-payout-timeout", "no-plugin", {
    host: "claude",
    evalRoot: join(scratch, "run-expired-ok"),
    verifiedDir: join(REPO, "plugin/evals/verified"),
    pluginDir: join(REPO, "plugin"),
    env: { HOME: expiredHome, PATH: "/usr/bin:/bin" },
    spawn: okSpawn,
  });
  assert.equal(expiredOk.execution.ok, true);
  assert.equal(expiredOk.authDiagnostic, undefined);

  const authTokenEnvKey = ["ANTHROPIC", "AUTH", "TOKEN"].join("_");
  for (const [label, extraEnv] of [
    ["token", { [authTokenEnvKey]: "present" }],
    ["bedrock", { CLAUDE_CODE_USE_BEDROCK: "1" }],
    ["vertex", { CLAUDE_CODE_USE_VERTEX: "1" }],
  ]) {
    const envOverride = runVerifiedTask("payment-payout-timeout", "no-plugin", {
      host: "claude",
      evalRoot: join(scratch, `run-env-${label}`),
      verifiedDir: join(REPO, "plugin/evals/verified"),
      pluginDir: join(REPO, "plugin"),
      env: { HOME: expiredHome, PATH: "/usr/bin:/bin", ...extraEnv },
      spawn: failSpawn,
    });
    assert.equal(envOverride.authDiagnostic, undefined, `expected undefined authDiagnostic for ${label}`);
  }

  const validHome = join(scratch, "valid-home");
  mkdirSync(join(validHome, ".claude"), { recursive: true });
  writeFileSync(
    join(validHome, ".claude", ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "fresh", expiresAt: Date.now() + 3_600_000 } }),
    "utf8",
  );
  const validFail = runVerifiedTask("payment-payout-timeout", "no-plugin", {
    host: "claude",
    evalRoot: join(scratch, "run-valid-fail"),
    verifiedDir: join(REPO, "plugin/evals/verified"),
    pluginDir: join(REPO, "plugin"),
    env: { HOME: validHome, PATH: "/usr/bin:/bin" },
    spawn: failSpawn,
  });
  assert.equal(validFail.authDiagnostic, undefined);

  const corruptHome = join(scratch, "corrupt-home");
  mkdirSync(join(corruptHome, ".claude"), { recursive: true });
  writeFileSync(join(corruptHome, ".claude", ".credentials.json"), "{bad json", "utf8");
  const corruptFail = runVerifiedTask("payment-payout-timeout", "no-plugin", {
    host: "claude",
    evalRoot: join(scratch, "run-corrupt-fail"),
    verifiedDir: join(REPO, "plugin/evals/verified"),
    pluginDir: join(REPO, "plugin"),
    env: { HOME: corruptHome, PATH: "/usr/bin:/bin" },
    spawn: failSpawn,
  });
  assert.match(String(corruptFail.authDiagnostic), /could not be parsed/i);

  const missingHome = join(scratch, "missing-home");
  mkdirSync(missingHome, { recursive: true });
  const missingFail = runVerifiedTask("payment-payout-timeout", "no-plugin", {
    host: "claude",
    evalRoot: join(scratch, "run-missing-fail"),
    verifiedDir: join(REPO, "plugin/evals/verified"),
    pluginDir: join(REPO, "plugin"),
    env: { HOME: missingHome, PATH: "/usr/bin:/bin" },
    spawn: failSpawn,
  });
  assert.match(String(missingFail.authDiagnostic), /No Claude credentials file found/i);
});

test("domain-overlays, source-access, root-cause-debug, dev skill budget, and lexical routing contracts hold", () => {
  const overlays = readFileSync(join(REPO, "plugin/shared/domain-overlays.md"), "utf8");
  assert.match(overlays, /Apply these six mechanical verification disciplines/);
  assert.match(overlays, /verified-working/i);
  assert.match(overlays, /no-op/i);
  assert.match(overlays, /undocumented.*Idempotency-Key|never invent.*Idempotency-Key/i);

  const sourceAccess = readFileSync(join(REPO, "plugin/shared/source-access.md"), "utf8");
  assert.ok(sourceAccess.includes("git -C <repo> grep -n -w -F -I"));

  const rootCauseDebug = readFileSync(join(REPO, "plugin/shared/root-cause-debug.md"), "utf8");
  assert.ok(rootCauseDebug.includes("git -C <repo> grep -n -w -F -I"));

  const devSkill = readFileSync(join(REPO, "plugin/skills/dev/SKILL.md"), "utf8");
  assert.ok(devSkill.length <= 8050, `dev/SKILL.md length ${devSkill.length} exceeds 8050 target`);

  const routing = evaluateSkillRoutingLexical(REPO);
  assert.equal(routing.ok, true, JSON.stringify(routing.failures));
  assert.ok(routing.casesChecked >= 34, `expected >= 34 routing cases, got ${routing.casesChecked}`);
});

test("prior-art cards fix distilly misattribution, caveman refs, claude-mem license, and stale spec/skill counts", () => {
  const distilly = readFileSync(join(REPO, "docs/prior-art/titanwings-distilly.md"), "utf8");
  assert.ok(distilly.includes("isGenericNonSpecificUrl"));
  assert.ok(distilly.includes("2026-12-18"));
  assert.doesNotMatch(distilly, /OpenAlex/);

  const caveman = readFileSync(join(REPO, "docs/prior-art/caveman.md"), "utf8");
  assert.doesNotMatch(caveman, /docs\/canon\//);
  assert.doesNotMatch(caveman, /closed in ADR 0081/);
  assert.match(caveman, /closed in ADR 0076/);

  const claudeMem = readFileSync(join(REPO, "docs/prior-art/thedotmack-claude-mem.md"), "utf8");
  assert.match(claudeMem, /^license:\s*Apache-2\.0$/m);
  assert.doesNotMatch(claudeMem, /the kit targets Claude Code only/);

  const openspec = readFileSync(join(REPO, "docs/prior-art/openspec.md"), "utf8");
  assert.match(openspec, /8 living domain specs/);

  const gstack = readFileSync(join(REPO, "docs/prior-art/gstack.md"), "utf8");
  assert.match(gstack, /not taken for nine skills/);

  const understand = readFileSync(join(REPO, "docs/prior-art/egonex-ai-understand-anything.md"), "utf8");
  assert.match(understand, /graph-index\.ts#L/);
  assert.equal(existsSync(join(REPO, "plugin/evals/verified/undocumented-payment-timeout/fixture.json")), true);
});
