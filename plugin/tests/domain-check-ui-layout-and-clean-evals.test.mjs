import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { UNDIFFABLE_TIER_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { isReviewer, reviewerVerdict, run as reviewerGateRun } from "../gates/reviewer-gate.mjs";
import { isSafeLocalUiCheckArgs } from "../lib/cli-registry.mjs";
import { weakenings } from "../lib/deploy-tier-edits.mjs";
import { scanDiffText, scanRepoRange } from "../lib/domain-check.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { auditHtmlFile, computeWcagContrast, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { DEFAULT_JUDGE_MODEL, MODEL, assertDistinctJudgeModel, isolatedEvalLaunch } from "../skills/devops/evals/harness/eval-options.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY_BIN = join(REPO, "bin/tedy.mjs");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

test("project-map schema validates domain_profile and topology, and deploy-tier-edits + profile-guard-gate block silent weakening", () => {
  const validMap = {
    name: "exchange",
    paths: ["/w/exchange"],
    repos: [{ path: ".", role: "BE" }],
    language: { pr_review: "vi" },
    domain_profile: "cex-dex",
    topology: "multi-team",
  };
  assert.deepEqual(validateMap(validMap), []);

  const badMap = { ...validMap, domain_profile: "unknown-domain", topology: "lone-wolf" };
  const badFindings = validateMap(badMap);
  assert.equal(badFindings.length, 2);
  assert.ok(badFindings.every((f) => f.status === "fail"));

  const lowered = weakenings(validMap, { ...validMap, domain_profile: "web2", topology: "solo" });
  assert.equal(lowered.length, 2);
  assert.ok(lowered.some((m) => m.includes("domain_profile")));
  assert.ok(lowered.some((m) => m.includes("topology")));

  const unsetTopoMap = { name: "app", paths: ["/w/app"], repos: [{ path: ".", role: "FE" }], language: { pr_review: "en" } };
  const unsetLowered = weakenings(unsetTopoMap, { ...unsetTopoMap, topology: "solo" });
  assert.equal(unsetLowered.length, 1);
  assert.match(unsetLowered[0], /topology/);

  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map set exchange domain_profile web2" } }),
    UNDIFFABLE_TIER_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map set exchange topology solo" } }),
    UNDIFFABLE_TIER_REASON,
  );
});

test("domain-check deterministically catches float money math, Math.random in orderbooks, swallowed settlement errors, destructive DDL, deleted security guards, and CODEOWNERS intersections", () => {
  const samplePatch = [
    "diff --git a/src/matching/settlement.ts b/src/matching/settlement.ts",
    "index 1111111..2222222 100644",
    "--- a/src/matching/settlement.ts",
    "+++ b/src/matching/settlement.ts",
    "@@ -10,4 +10,6 @@ export async function settleOrder(rawPrice: string) {",
    "-  verifySignature(payload, sig);",
    "+  const fillPrice = parseFloat(rawPrice) * 1.0025;",
    "+  const orderNonce = Math.random().toString(36);",
    "+  try { await submitLeg(); } catch (_err) {}",
    "diff --git a/migrations/20261205_drop.sql b/migrations/20261205_drop.sql",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/migrations/20261205_drop.sql",
    "@@ -0,0 +1,2 @@",
    "+ALTER TABLE ledger_entries DROP COLUMN legacy_fee;",
  ].join("\n");

  const cexFindings = scanDiffText(samplePatch, { domainProfile: "cex-dex", topology: "multi-team" });
  const rules = new Set(cexFindings.map((f) => f.rule));
  assert.equal(rules.has("float-money-arithmetic"), true);
  assert.equal(rules.has("non-deterministic-rng"), true);
  assert.equal(rules.has("swallowed-critical-error"), true);
  assert.equal(rules.has("deleted-security-guard"), true);
  assert.equal(rules.has("destructive-migration-ddl"), true);

  const web2SoloFindings = scanDiffText(samplePatch, { domainProfile: "web2", topology: "solo" });
  assert.equal(web2SoloFindings.some((f) => f.rule === "float-money-arithmetic"), false);
  assert.equal(web2SoloFindings.some((f) => f.rule === "destructive-migration-ddl"), false);

  const repo = tempDir("tedy-domain-repo-");
  mkdirSync(join(repo, ".github"), { recursive: true });
  mkdirSync(join(repo, "src/payments/sub"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, ".github/CODEOWNERS"), "/src/payments/**/*.ts @org/payments-team @org/security-team # inline @ignored\n");
  writeFileSync(join(repo, "src/payments/sub/charge.ts"), "export function charge(cents: bigint) {\n  verifyHmac(cents);\n  return cents;\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "security: enforce verifyHmac on charge"]);
  writeFileSync(join(repo, "src/payments/sub/charge.ts"), "export function charge(amount: string) {\n  const totalAmount = Number(amount) * 0.99;\n  return totalAmount;\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "feat: update charge"]);

  const rangeRes = scanRepoRange(repo, { base: "HEAD~1", head: "HEAD", domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(rangeRes.ok, false);
  assert.ok(rangeRes.findings.some((f) => f.rule === "codeowners-multi-owner" && f.owners.length === 2));
  assert.ok(rangeRes.findings.some((f) => f.rule === "deleted-security-guard" && /security: enforce verifyHmac/.test(f.blameSubject || "")));
  assert.ok(rangeRes.findings.some((f) => f.rule === "float-money-arithmetic"));
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} domain-check --base HEAD~1 --head HEAD --json`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} domain-check --repo /tmp/other`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check index.html --width 1280`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check https://example.com --width 1280`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check http://127.0.0.1:6379 --width 1280`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check index.html --chrome /tmp/evil`, REPO), false);
  assert.throws(() => scanRepoRange(repo, { base: "HEAD~1", head: "HEAD", domainProfile: "fintech" }), /invalid domain profile/);
  assert.equal(isReviewer({ tool_name: "Bash", agent_type: "tedy:reviewer" }), true);
  assert.equal(reviewerVerdict(`node ${join(REPO, "plugin/scripts/domain-check.mjs")} scan --base HEAD~1 --head HEAD`, repo).decision, "allow");
  assert.equal(reviewerVerdict(`node ${join(REPO, "plugin/scripts/domain-check.mjs")} scan --repo /other`, repo).decision, "deny");
  assert.equal(typeof reviewerGateRun, "function");
});

test("ui-layout-check computes WCAG contrast accurately and audits live DOM overflow, tap targets, and oklch contrast via headless Chrome CDP", async () => {
  const blackOnWhite = computeWcagContrast([0, 0, 0, 1], [255, 255, 255, 1]);
  assert.ok(blackOnWhite > 20.9 && blackOnWhite <= 21.1);
  const lowGray = computeWcagContrast([170, 170, 170, 1], [255, 255, 255, 1]);
  assert.ok(lowGray < 2.5);

  assert.equal(existsSync(join(REPO, "plugin/shared/ui-craft.md")), true);
  assert.equal(existsSync(join(REPO, "plugin/shared/root-cause-debug.md")), true);

  const chromeBin = findChromeBinary();
  if (!chromeBin) return;

  const dir = tempDir("tedy-ui-cdp-");
  const badHtml = join(dir, "bad.html");
  writeFileSync(
    badHtml,
    `<!DOCTYPE html><html lang="en"><head><style>
      body { margin: 0; background: oklch(0.98 0.01 240); font-family: sans-serif; }
      .wide { width: 2200px; height: 30px; background: #eee; }
      .low-contrast { color: oklch(0.86 0.02 240); font-size: 14px; padding: 8px; }
      button.tiny { width: 14px; height: 14px; padding: 0; border: 1px solid #000; font-size: 9px; }
    </style></head><body>
      <div class="wide">Overflow banner</div>
      <p class="low-contrast">Unreadable oklch text</p>
      <button class="tiny">x</button>
    </body></html>`,
  );

  const report = await auditHtmlFile(badHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((i) => i.kind === "horizontal-overflow"));
  assert.ok(report.issues.some((i) => i.kind === "low-contrast"));
  assert.ok(report.issues.some((i) => i.kind === "small-tap-target"));

  const cleanHtml = join(dir, "clean.html");
  writeFileSync(
    cleanHtml,
    `<!DOCTYPE html><html lang="en"><head><style>
      body { margin: 0; background: #ffffff; color: #111827; font-family: sans-serif; padding: 24px; }
      button { min-width: 44px; min-height: 36px; padding: 8px 16px; background: #0f172a; color: #ffffff; border: none; }
      .hidden-parent { display: none; }
    </style></head><body>
      <h1>Accessible Screen</h1>
      <button type="button">Save Changes</button>
      <div class="hidden-parent"><p style="color:#eee">Hidden modal text</p><button style="width:10px;height:10px">x</button></div>
    </body></html>`,
  );
  const cleanReport = await auditHtmlFile(cleanHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.issues));
  if (existsSync("/bin/false")) {
    await assert.rejects(() => auditHtmlFile(cleanHtml, { chromeBin: "/bin/false", timeoutMs: 2000 }), /Chrome exited early/);
  }
});

test("the page check gives its Chrome a temporary folder of its own and removes it, unless Chrome's socket path would not fit in it", async () => {
  const dir = tempDir("tedy-ui-temp-");
  const page = join(dir, "page.html");
  const fakeChrome = join(dir, "chrome");
  writeFileSync(page, "<!DOCTYPE html>");
  writeFileSync(fakeChrome, '#!/bin/sh\nmkdir "$TMPDIR/left-by-chrome"\n', { mode: 0o700 });
  const before = process.env.TMPDIR;
  const leftIn = async (name, audit) => {
    const temp = join(dir, name);
    mkdirSync(temp);
    process.env.TMPDIR = temp;
    try {
      await audit();
      return readdirSync(temp);
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
  };
  const exitsEarly = () => assert.rejects(() => auditHtmlFile(page, { chromeBin: fakeChrome, timeoutMs: 5000 }), /Chrome exited early/);
  assert.deepEqual(await leftIn("t", exitsEarly), []);
  assert.deepEqual(await leftIn("t".repeat(60), exitsEarly), ["left-by-chrome"]);
  if (findChromeBinary()) assert.deepEqual(await leftIn("real", () => auditHtmlFile(page, { timeoutMs: 45000 })), []);
});

const LATE_SPAWN = `import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const { spawn } = child;
child.spawn = (...args) => {
  const started = spawn(...args);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  return started;
};
syncBuiltinESMExports();
`;

for (const moment of ["while Chrome starts", "halfway"]) test(`a page check that is stopped ${moment} takes its Chrome and its temporary folder with it`, async () => {
  const dir = tempDir("tedy-ui-stopped-");
  const preload = join(dir, "late-spawn.mjs");
  writeFileSync(preload, moment === "halfway" ? "" : LATE_SPAWN);
  const temp = join(dir, "t");
  const fakeChrome = join(dir, "chrome");
  mkdirSync(temp);
  writeFileSync(join(dir, "page.html"), "<!DOCTYPE html>");
  writeFileSync(fakeChrome, '#!/bin/sh\necho $$ > "$0.pid.part"\nmv "$0.pid.part" "$0.pid"\nexec sleep 60\n', { mode: 0o700 });
  const check = spawn(process.execPath, ["--import", preload, join(REPO, "plugin/scripts/ui-layout-check.mjs"), join(dir, "page.html"), "--chrome", fakeChrome], { stdio: "ignore", env: { ...process.env, TMPDIR: temp } });
  const closed = once(check, "close");
  for (let tries = 0; !existsSync(`${fakeChrome}.pid`) && tries < 200; tries += 1) await new Promise((done) => setTimeout(done, 25));
  const chrome = Number(readFileSync(`${fakeChrome}.pid`, "utf8"));
  assert.equal(readdirSync(temp).length, 1);
  check.kill("SIGTERM");
  assert.deepEqual(await closed, [null, "SIGTERM"]);
  assert.deepEqual(readdirSync(temp), []);
  const gone = () => {
    try {
      return !process.kill(chrome, 0);
    } catch (error) {
      return error.code === "ESRCH";
    }
  };
  for (let tries = 0; !gone() && tries < 200; tries += 1) await new Promise((done) => setTimeout(done, 25));
  assert.ok(gone());
});

test("a page check that is stopped waits for the helpers of its Chrome, so none of them writes the temporary folder again", async () => {
  const dir = tempDir("tedy-ui-helper-");
  const temp = join(dir, "t");
  const fakeChrome = join(dir, "chrome");
  mkdirSync(temp);
  writeFileSync(join(dir, "page.html"), "<!DOCTYPE html>");
  writeFileSync(fakeChrome, '#!/bin/sh\nfor word in "$@"; do case "$word" in --user-data-dir=*) data="${word#*=}";; esac; done\n(trap "" TERM; sleep 1; mkdir -p "$data/Default"; echo state > "$data/Default/State") &\necho $$ > "$0.pid"\nexec sleep 60\n', { mode: 0o700 });
  const check = spawn(process.execPath, [join(REPO, "plugin/scripts/ui-layout-check.mjs"), join(dir, "page.html"), "--chrome", fakeChrome], { stdio: "ignore", env: { ...process.env, TMPDIR: temp } });
  const closed = once(check, "close");
  for (let tries = 0; !existsSync(`${fakeChrome}.pid`) && tries < 200; tries += 1) await new Promise((done) => setTimeout(done, 25));
  check.kill("SIGTERM");
  assert.deepEqual(await closed, [null, "SIGTERM"]);
  await new Promise((done) => setTimeout(done, 1200));
  assert.deepEqual(readdirSync(temp), []);
});

const PHONE = '<meta name="viewport" content="width=device-width, initial-scale=1">';

function phoneAudit(chromeBin) {
  const dir = tempDir("tedy-ui-phone-");
  return (body, options = {}) => {
    const page = join(dir, "page.html");
    writeFileSync(page, `<!DOCTYPE html><html lang="en"><head>${PHONE}</head><body>${body}</body></html>`);
    return auditHtmlFile(page, { chromeBin, viewportWidth: 390, viewportHeight: 844, timeoutMs: 45000, ...options });
  };
}

test("the page check at phone width sees a page wider than the phone, waits for late content, and never calls an empty or unread page clean", async () => {
  const chromeBin = findChromeBinary();
  if (!chromeBin) return;
  const audit = phoneAudit(chromeBin);
  const found = async (body, options) => (await audit(body, options)).issues.map(({ kind, selector, selectors }) => [kind, ...(selectors ?? [selector])].join(" "));
  const wide = await audit('<h1>Title</h1><div id="wide" style="width:500px">wider than a phone</div>');
  assert.deepEqual(wide.viewport, { width: 390, height: 844 });
  assert.deepEqual(wide.issues.map((issue) => [issue.kind, issue.selectors]), [["horizontal-overflow", ["div#wide"]]]);
  assert.match(wide.issues[0].detail, /exceeds viewport 390px$/);
  assert.deepEqual(await found('<p>Loading</p><script>setTimeout(() => { document.body.innerHTML = "<div id=late style=width:600px>late</div>"; }, 250)</script>'), ["horizontal-overflow div#late"]);
  assert.deepEqual(await found("<div></div>"), ["nothing-rendered body"]);
  const inShadow = (name, inside) => `<${name}></${name}><script>document.querySelector("${name}").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(inside)};</script>`;
  const sprite = '<svg width="0" height="0" style="position:absolute"><symbol id="i"><path d="M0 0h9"/></symbol></svg>';
  const unseen = `${sprite}<img src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" width="1" height="1" alt=""><iframe style="width:0;height:0;border:0"></iframe><p style="position:absolute;width:1px;height:1px;overflow:hidden">Page loaded</p><p style="position:absolute;left:-9999px">Page loaded</p><p style="position:absolute;clip:rect(0,0,0,0)">Page loaded</p>`;
  assert.deepEqual(await found(`<div id="root"></div>${unseen}${inShadow("x-announcer", '<div style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Home</div>')}`), ["nothing-rendered body"]);
  assert.deepEqual(await found('<p style="line-height:0">Label</p>'), []);
  assert.deepEqual(await found(`${sprite}<script>setTimeout(() => { document.body.innerHTML = "<div id=late style=width:600px>late</div>"; }, 800)</script>`), ["horizontal-overflow div#late"]);
  const card = await audit(`<iframe style="width:200px;height:90px"></iframe>${inShadow("x-card", "<p>Balance 12.50</p>")}`);
  assert.deepEqual([card.issues, card.notRead], [[], "1 iframe(s), 1 web component(s)"]);
  await assert.rejects(() => audit('<form tabindex="0"><input name="getClientRects" aria-label="x"></form>'), /the page check did not run on .*getClientRects is not a function/);
  const parts = '<nav><a href="#a" style="font-size:9px">x</a></nav><main id="part"><h2>Part</h2><p id="cut" style="width:60px;overflow:hidden;white-space:nowrap">A label that is cut off</p></main><div style="width:900px">wide elsewhere</div>';
  assert.deepEqual(await found(parts, { within: "#part" }), ["clipped-text p#cut"]);
  assert.deepEqual(await found(`<p class="part" hidden>desktop copy</p><p class="part">short</p>${parts.replace("<p ", '<p class="part" ')}`, { within: ".part" }), ["clipped-text p#cut.part"]);
  await assert.rejects(() => audit(parts, { within: "#gone" }), /nothing on this page matches --within #gone/);
  const bare = join(tempDir("tedy-ui-bare-"), "bare.html");
  writeFileSync(bare, '<!DOCTYPE html><html lang="en"><body><div style="width:900px">wide</div></body></html>');
  await assert.rejects(() => auditHtmlFile(bare, { chromeBin, viewportWidth: 390, viewportHeight: 844, timeoutMs: 45000 }), /laid out 980px wide in a window of 390px: its viewport meta tag is missing or asks for that width/);
  assert.deepEqual(await found('<main style="height:100vh;overflow-y:auto"><p>Balance</p><div id="wide" style="width:500px">wider than its own scrolling frame</div></main>'), ["horizontal-overflow div#wide"]);
  assert.deepEqual(await found('<div style="overflow-x:auto;display:flex"><div style="flex:none;width:300px;height:500px">First slide</div><div style="flex:none;width:300px;height:500px">Second slide</div></div>'), []);
  const steps = '<div style="display:flex"><p style="flex:none;width:390px;height:500px">First step</p><p style="flex:none;width:390px;height:500px">Second step</p></div>';
  assert.deepEqual(await found(`<div style="height:100vh;overflow-x:auto">${steps}</div>`), []);
  assert.deepEqual(await found(`<div style="height:100vh;overflow:auto"><div style="display:grid;grid-template-columns:60px repeat(4,120px)">${"<p>Free</p>".repeat(200)}</div></div>`), []);
  assert.deepEqual(await found(`<div style="height:100vh;overflow-x:auto;scroll-snap-type:x mandatory"><p>Welcome</p>${steps}</div>`), []);
  const frame = (style, inside) => `<main style="height:100vh;overflow-y:auto;${style}">${inside}</main>`;
  assert.deepEqual(await found(frame("display:grid;grid-template-columns:1fr 1fr;align-content:start", '<p>Coffee</p><p id="wide" style="white-space:nowrap">A product name that is far too long for one half of a phone</p>')), ["horizontal-overflow p#wide"]);
  assert.deepEqual(await found(frame("scroll-snap-type:y mandatory", '<div id="wide" style="width:500px;height:844px">A card of the feed that is wider than the phone</div><p style="height:844px">Next card</p>')), ["horizontal-overflow div#wide"]);
  assert.deepEqual(await found(Array.from({ length: 3000 }, (_, at) => `<div style="font:14px/1 Arial">Row ${at} of the shop</div>`).join("")), []);
  assert.match((await audit('<style>body{overflow-x:hidden}</style><div style="width:600px">wide</div>')).issues[0].detail, /exceeds viewport 390px, and hiding it on one of html and body does not stop a finger on a phone$/);
  assert.deepEqual(await found('<style>html,body{overflow-x:hidden}</style><p id="long" style="white-space:nowrap">The other owners have a whole day to answer before this request ends</p>'), ["clipped-text p#long"]);
  assert.deepEqual(await found('<style>@keyframes in{from{transform:translate3d(100%,0,0)}}main{animation:in .7s}</style><main style="height:100vh">Slides in from the right</main>'), []);
});

test("the page check says that a part shows only when a scroll can bring it into sight", async () => {
  const chromeBin = findChromeBinary();
  if (!chromeBin) return;
  const audit = phoneAudit(chromeBin);
  const empty = async (body, within) => (await audit(body, { within })).issues.some((issue) => issue.kind === "nothing-rendered");
  const rows = "<p>Row</p>".repeat(90);
  const shell = (style, to) => `<div id="shell" style="${style}"><p id="part">Balance 12.50</p>${rows}<p id="last">The end</p></div><script>document.getElementById("shell").scrollTo(0, ${to});</script>`;
  const chat = `<div id="chat" style="height:100vh;overflow-y:auto;display:flex;flex-direction:column-reverse">${Array.from({ length: 60 }, (_, at) => `<p id="m${at}" style="flex:none;padding:10px">Message ${at}</p>`).join("")}</div>`;
  const answers = {
    "scrolled away in the window": [await empty(`<p id="part">Balance 12.50</p>${rows}<script>scrollTo(0, 9999);</script>`, "#part"), false],
    "scrolled away in a shell": [await empty(shell("height:100vh;overflow-y:auto", 9999), "#part"), false],
    "not yet reached in a shell": [await empty(shell("height:100vh;overflow-y:auto", 0), "#last"), false],
    "scrolled away in a fixed shell": [await empty(shell("position:fixed;inset:0;overflow-y:auto", 9999), "#part"), false],
    "not yet reached in a fixed shell": [await empty(shell("position:fixed;inset:0;overflow-y:auto", 0), "#last"), false],
    "scrolled away in the shell of a component": [await empty(`<x-shell><p id="part">Balance 12.50</p>${rows}</x-shell><script>const root = document.querySelector("x-shell").attachShadow({ mode: "open" }); root.innerHTML = '<main style="height:100vh;overflow-y:auto"><slot></slot></main>'; root.firstChild.scrollTo(0, 9999);</script>`, "#part"), false],
    "slide three of a row": [await empty('<div id="row" style="display:flex;overflow-x:auto"><p id="part" style="flex:none;width:390px">First</p><p style="flex:none;width:390px">Second</p><p style="flex:none;width:390px">Third</p></div><script>document.getElementById("row").scrollTo(780, 0);</script>', "#part"), false],
    "an open sheet": [await empty('<p>Page</p><div id="part" style="position:fixed;inset:auto 0 0 0;height:300px">Confirm the transfer</div>', "#part"), false],
    "a closed sheet": [await empty('<p>Page</p><div id="part" style="position:fixed;inset:auto 0 0 0;height:300px;transform:translateY(100%)">Confirm the transfer</div>', "#part"), true],
    "a closed sheet in an open frame": [await empty('<p>Page</p><div style="position:fixed;inset:0;pointer-events:none"><div id="part" style="position:absolute;inset:auto 0 0 0;height:300px;transform:translateY(100%)">Confirm the transfer</div></div>', "#part"), true],
    "a drawer closed to the right": [await empty('<p>Page</p><div id="part" style="position:fixed;inset:0 0 0 auto;width:300px;transform:translateX(100%)">Settings</div>', "#part"), true],
    "a drawer closed to the left": [await empty('<p>Page</p><div id="part" style="position:fixed;inset:0 auto 0 0;width:300px;transform:translateX(-100%)">Settings</div>', "#part"), true],
    "a page placed absolutely while html and body hide what is beside them": [await empty('<style>html,body{overflow-x:hidden}body{margin:0}</style><div style="position:absolute;inset:0"><h1>Wallet</h1><p>Balance 12.50</p></div>'), false],
    "a page placed absolutely in a frame that scrolls nothing": [await empty('<style>body{margin:0}</style><div style="position:relative;height:90vh"><main style="overflow:auto"><div id="part" style="position:absolute;inset:0"><p>Balance 12.50</p></div></main></div>', "#part"), false],
    "text in a frame without height": [await empty('<style>body{margin:0}</style><div style="height:0;overflow:auto"><p>Balance 12.50</p></div>'), true],
    "a message in a list that grows upwards": [await empty(`${chat}<script>document.getElementById("chat").scrollTop = -900;</script>`, "#m18"), false],
    "an older message in a list that grows upwards": [await empty(chat, "#m35"), false],
    "the end of a strip that runs to the left": [await empty('<div dir="rtl" style="display:flex;overflow-x:auto;width:200px;margin-left:190px"><p style="flex:none;width:190px">First</p><p style="flex:none;width:190px">Second</p><p id="part" style="flex:none;width:190px">Third</p></div>', "#part"), false],
    "a button fixed in a page that moves as one": [await empty('<div style="transform:translateZ(0);min-height:1600px"><p>Orders</p><button id="part" style="position:fixed;bottom:20px;left:20px">Create order</button></div>', "#part"), false],
    "above the top of a shell": [await empty('<div style="height:100vh;overflow-y:auto;position:relative"><a id="part" href="#x" style="position:absolute;top:-60px">Skip</a><p>Page</p></div>', "#part"), true],
    "a component without a box of its own": [await empty('<x-app style="display:contents"></x-app><script>document.querySelector("x-app").attachShadow({ mode: "open" }).innerHTML = "<p>Balance 12.50</p>";</script>'), false],
  };
  assert.deepEqual(Object.fromEntries(Object.entries(answers).map(([name, [got]]) => [name, got])), Object.fromEntries(Object.entries(answers).map(([name, [, want]]) => [name, want])));
  assert.equal((await audit('<p>Page</p><x-app style="display:contents"></x-app><script>document.querySelector("x-app").attachShadow({ mode: "open" }).innerHTML = "<p>Balance 12.50</p>";</script>')).notRead, "1 web component(s)");
});

test("a page that did not load, answered with an error or moved on is never called clean at the address that was asked for", async (t) => {
  const chromeBin = findChromeBinary();
  if (!chromeBin) return;
  const html = (body) => `<!DOCTYPE html><html lang="en"><head>${PHONE}</head><body>${body}</body></html>`;
  const moving = (to) => html(`<p>One moment</p><script>setInterval(() => document.body.append(document.createElement("i")), 20); setTimeout(() => location.replace(${to}), 150);</script>`);
  const pages = {
    "/lost": [404, html("<p>There is no such page</p>")],
    "/login": [200, html("<p>Sign in</p>")],
    "/home": [200, moving('"/login"')],
    "/round": [200, moving('"/round?" + Math.random()')],
  };
  const server = createServer((request, reply) => {
    const [status, body] = pages[request.url.split("?")[0]] ?? [204, ""];
    reply.writeHead(status, { "content-type": "text/html" }).end(body);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => server.close());
  const at = (path) => `http://127.0.0.1:${server.address().port}${path}`;
  const check = (address) => {
    const child = spawn(process.execPath, [join(REPO, "plugin/scripts/ui-layout-check.mjs"), address, "--width", "390", "--chrome", chromeBin]);
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
    return once(child, "close").then(([code]) => [code, said]);
  };
  const [lost, home, round, dead] = await Promise.all([at("/lost"), at("/home"), at("/round"), "http://127.0.0.1:9/"].map(check));
  assert.deepEqual(lost, [2, `ui-layout-check: ${at("/lost")} answered with status 404, so this may not be the screen; to measure it all the same, open it in a session\n`]);
  assert.deepEqual(home, [0, `ui-layout-check (390x800): clean on ${at("/login")}, where ${at("/home")} led\n`]);
  assert.equal(round[0], 2);
  assert.match(round[1], /^ui-layout-check: (?:the page moved on to another address twice while it was measured; open the last one, or measure it in a session|Inspected target navigated or closed)\n$/);
  assert.equal(dead[0], 2);
  assert.match(dead[1], /^ui-layout-check: http:\/\/127\.0\.0\.1:9\/ did not load: net::ERR_/);
});

const LAYOUT_STYLE = "<style>@keyframes run{to{transform:translateX(-100%)}}*{box-sizing:border-box}body{margin:0;font:16px/20px Arial}p{margin:0}.row{display:flex;gap:15px;width:360px}.btn{display:flex;align-items:center;justify-content:center;flex:1 1 0%;min-width:80px;min-height:44px;border:0;background:#ddd;color:#111;font:600 16px/20px Arial}.cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.card{background:#eee;padding:12px;width:200px}</style>";
const LAYOUT_FAULTS = [
  ["outside-box", '<div class="row"><button class="btn" style="white-space:nowrap">Top up is paused now</button><button class="btn">Send</button><button class="btn">Exchange</button></div>', "white-space:nowrap", ""],
  ["outside-box", '<div class="row"><button class="btn" style="height:44px">No, keep all of it as it is for now please</button><button class="btn">Yes</button><button class="btn">Later</button></div>', "height:44px", "min-height:44px"],
  ["outside-box", '<div class="card"><div style="display:flex;gap:5px"><button style="flex:none;padding:0 14px;height:44px">Send it now</button><button style="flex:none;padding:0 14px;height:44px">Cancel request</button></div></div>', "display:flex;", "display:flex;flex-wrap:wrap;"],
  ["outside-box", '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:300px"><span>12 Dec</span><span>0.000012345678</span><span>125.00</span><span>Open</span></div>', "0.000012345678", "0.00001"],
  ["outside-box", '<div style="height:80px;overflow-y:auto"><div style="display:flex"><p style="background:#def">averyveryverylongunbrokenwordthatnobodyshouldtypebutsomeonealwaysdoes</p></div></div>', "background:#def", "background:#def;overflow-wrap:anywhere"],
  ["outside-box", '<div style="overflow-x:auto;width:300px"><div style="width:420px"><button style="width:90px;height:36px;white-space:nowrap;text-align:left">Waiting for approval</button></div></div>', "width:90px;", ""],
  ["clipped-text", '<div class="card" style="height:70px;overflow:hidden"><p>You can spend 20.00 more today and 140.00 more this week before asking the owner</p></div>', "height:70px;", ""],
  ["clipped-text", '<div style="height:80px;overflow:hidden auto"><p style="white-space:nowrap">The other owners have a whole day to answer before this ends</p></div>', "white-space:nowrap", ""],
  ["shortened-text", '<div class="card"><p class="cut">1,234.567891234567 COIN</p></div>', 'class="cut"', ""],
  ["clipped-text", '<div style="width:37px;overflow:hidden;font-size:20px">1250</div>', "width:37px", "width:60px"],
  ["clipped-text", '<div class="cut" style="display:flex;width:140px">Balance 1,250,000.00 COIN</div>', "width:140px", "width:240px"],
  ["clipped-text", '<div style="position:fixed;bottom:0;white-space:nowrap">Your transfer was sent and will arrive in the other account in a few minutes</div>', "white-space:nowrap", ""],
  ["clipped-text", '<div style="position:fixed;top:0;left:50%;transform:translateX(-50%);white-space:nowrap;background:#222;color:#fff">Copied the address of the other account, paste it where you need it</div>', "white-space:nowrap", ""],
  ["clipped-text", '<div style="position:relative;overflow:hidden;width:160px;height:90px;background:#ccd"><p style="position:absolute;left:8px;bottom:8px;white-space:nowrap">Winter offer ends on Sunday night</p></div>', "white-space:nowrap", ""],
  ["outside-box", '<button style="width:136px;height:44px;white-space:nowrap;border:0"><span style="position:relative;top:1px">Pay 1,250.00 COIN today</span></button>', "white-space:nowrap", ""],
  ["outside-box", '<div class="card"><button style="width:100px;height:44px;margin-left:120px;margin-right:-50px">Move it out</button></div>', "margin-left:120px;margin-right:-50px", ""],
  ["outside-box", '<div class="card" style="height:60px"><div style="margin:0 -4px"><p>Fee 0.05</p><button style="height:44px">Confirm the fee</button></div></div>', "height:60px", ""],
  ["clipped-text", '<div style="display:flex;width:280px;overflow:hidden"><span style="flex:none;width:268px">A long name</span><button style="flex:none;width:100px;height:44px">Pay now</button></div>', "width:268px", "width:150px"],
];
const LAYOUT_FINE = '<div class="card" style="margin-left:30px"><button style="width:44px;height:44px;margin-left:-32px" aria-label="Go back"></button>Send</div><div style="position:fixed;bottom:0;white-space:nowrap;animation:run 60s linear infinite">Coffee 4.20 up, tea 3.10 down, sugar 1.05 up, milk 0.99 down, bread 2.40 up</div><div class="card" style="position:relative;overflow:hidden">Story<a href="#a" aria-label="Read the story" style="position:absolute;inset:-8px"></a></div><div class="card" style="height:44px;padding:0"><details><summary>More</summary><p>Words that stay folded away until somebody opens them, line after line after line</p></details></div><button class="btn"><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">Close this dialog now</span>Close</button><button class="btn"><span style="position:absolute;width:18px;height:18px;overflow:hidden;clip-path:inset(50%)">Copy the install command</span>Copy</button><div style="overflow:hidden;width:200px"><div style="display:flex;transform:translateX(-40px)"><p style="flex:none;width:180px">First slide</p><p style="flex:none;width:180px">Second slide</p></div></div><div style="overflow-x:auto;width:200px"><p style="width:600px">A strip that is meant to move sideways when it is dragged with a finger</p></div><div class="card" style="position:relative;margin-top:30px">Photo<button style="position:absolute;top:-8px;right:-8px;width:24px;height:24px" aria-label="Remove photo"></button></div><div style="overflow:hidden;width:300px"><div style="display:flex;width:520px;translate:0 0"><p style="width:260px">Offer number one</p><p style="width:260px;white-space:nowrap">Offer number two: free transfers all week</p></div></div><div class="card"><span style="display:inline-block;margin-top:-24px;background:#111;color:#fff">Most popular</span><p>Pro plan</p></div><div style="display:flex;justify-content:space-between;padding:0 40px"><div style="width:32px"><div style="display:flex;justify-content:center;white-space:nowrap;font-size:12px">Address</div></div><div style="width:32px"><div style="display:flex;justify-content:center;white-space:nowrap;font-size:12px">Shipping</div></div></div><aside style="width:64px;overflow:hidden"><a href="#h" style="display:flex;align-items:center;width:240px;height:44px"><svg width="24" height="24" style="flex:none;margin:0 20px"><path d="M4 12h16"/></svg><span>Home page</span></a></aside><style>.pic::before{content:"+";font-size:20px}.dot{flex:none;width:32px;height:32px;margin:0 16px;border-radius:50%;background:#b30}</style><aside style="width:64px;overflow:hidden"><a href="#i" style="display:flex;align-items:center;width:240px;height:44px"><i class="pic" style="flex:none;width:64px;text-align:center"></i><span>Orders of today</span></a><a href="#j" style="display:flex;align-items:center;width:240px;height:44px;margin-top:8px"><b class="dot"></b><span>Customers</span></a><a href="#k" class="pic" style="display:block;width:240px;height:44px;margin-top:8px;padding-left:20px;white-space:pre"><span style="margin-left:60px">Reports</span></a></aside><nav style="display:flex;height:56px;margin-top:60px;background:#eee"><button style="width:56px;height:56px;margin-top:-32px">Pay</button></nav><div style="position:relative"><div style="display:flex;justify-content:space-between;padding:0 40px"><div style="width:32px"><div style="display:flex;justify-content:center;white-space:nowrap;font-size:12px">Exchange</div></div></div><a href="#a" aria-label="Open" style="position:absolute;inset:0"></a></div><div class="card" style="margin-top:40px"><p style="position:relative;top:-20px">Best price</p><span style="position:relative;top:-48px">Free gift</span></div><div class="card" style="position:relative;overflow:hidden"><p aria-hidden="true" style="position:absolute;left:8px;white-space:nowrap;font:48px/56px Arial">Winter offer</p>Plan</div>' + `<div style="height:100vh;background:#fff">${"<p>A line of plain text on one flat colour</p>".repeat(60)}</div><div style="overflow-x:auto;width:300px"><div style="display:flex;background:#eee"><span style="flex:none;width:200px">First cell of a wide row</span><span style="flex:none;width:200px">Second cell of a wide row</span></div></div>`;

test("the page check names text that is cut, shortened or sticking out of its box, and leaves the repaired page alone", async () => {
  const chromeBin = findChromeBinary();
  if (!chromeBin) return;
  const audit = phoneAudit(chromeBin);
  const kinds = new Set(LAYOUT_FAULTS.map(([kind]) => kind));
  const layout = async (parts) => (await audit(LAYOUT_STYLE + parts.map((part, at) => `<section id="s${at}">${part}</section>`).join("") + LAYOUT_FINE)).issues.filter((issue) => kinds.has(issue.kind) || issue.kind === "horizontal-overflow");
  const samples = LAYOUT_FAULTS.map(([, part]) => part);
  const broken = [...await layout(samples.slice(0, 7)), ...await layout(samples.slice(7))];
  for (const [kind, part] of LAYOUT_FAULTS) assert.ok(broken.some((issue) => issue.kind === kind && part.includes(issue.text.slice(0, 11))), `${kind} missed in ${part}\n${JSON.stringify(broken, null, 1)}`);
  assert.deepEqual(await layout(LAYOUT_FAULTS.map(([, part, from, to]) => part.replaceAll(from, to))), []);
});

test("--session reads the page an agent-browser session has open, without navigating it, and opens no session of its own", () => {
  const dir = tempDir("tedy-ui-session-");
  const write = (name, value, mode) => writeFileSync(join(dir, name), value, { mode });
  write("agent-browser", `#!/bin/sh
echo "$*" >> '${dir}/calls'
case "$*" in *"session list"*) echo '{"success":true,"data":{"sessions":["tester-1"]}}'; exit 0;; esac
cat > '${dir}/asked'
cat '${dir}/reply'
`, 0o700);
  const check = (args, reply) => {
    write("calls", "");
    write("reply", JSON.stringify(reply ?? {}));
    return spawnSync(process.execPath, [join(REPO, "plugin/scripts/ui-layout-check.mjs"), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:/usr/bin:/bin` } });
  };
  const page = (issues) => ({ success: true, data: { origin: "https://app.example.com/send?ref=1#data=private", result: { viewport: { width: 390, height: 844 }, counts: {}, issues } } });
  const clean = check(["--session", "tester-1", "--within", "#send", "--tma", "--json"], page([]));
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout), { ok: true, targetUrl: "https://app.example.com/send", tma: true, keyboard: "not checked in a session", viewport: { width: 390, height: 844 }, counts: {}, issues: [] });
  assert.equal(readFileSync(join(dir, "calls"), "utf8"), "--json session list\n--json --session tester-1 eval --stdin\n");
  const asked = readFileSync(join(dir, "asked"), "utf8");
  assert.match(asked, /const WITHIN = "#send";/);
  assert.ok(asked.indexOf("document.fonts.ready") < asked.indexOf("const WITHIN"), "the page settles before it is measured");
  const failed = check(["--session=tester-1"], page([{ kind: "clipped-text", selector: "p", detail: "reaches 40px across, cut off by p", text: "Total" }]));
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /^\[FAIL\] clipped-text \(p\): reaches 40px across, cut off by p · "Total"\n$/);
  const noticed = check(["--session", "tester-1"], page([{ kind: "shortened-text", selector: "p", detail: "shown cut short with an ellipsis", text: "A long name" }]));
  assert.equal(noticed.status, 0);
  assert.match(noticed.stdout, /^\[NOTICED\] shortened-text \(p\): shown cut short with an ellipsis · "A long name"\nui-layout-check \(390x844\): clean on https:\/\/app\.example\.com\/send\n$/);
  assert.match(check(["--session", "tester-1"], { success: false, data: null, error: "Evaluation error: boom\n at x" }).stderr, /the page check did not run in session tester-1: Evaluation error: boom\n$/);
  const refused = (args, change) => check(["--session", "tester-1", ...args], change(page([])));
  const desktop = refused(["--tma"], (reply) => { reply.data.result.viewport.width = 1280; return reply; });
  assert.equal(desktop.status, 2);
  assert.match(desktop.stderr, /session tester-1 is 1280px wide, and --tma measures a phone screen; run `agent-browser --session tester-1 set viewport 390 664` first/);
  for (const origin of ["about:blank", "chrome-error://chromewebdata/"]) assert.match(refused([], (reply) => ({ ...reply, data: { ...reply.data, origin } })).stderr, /session tester-1 shows an empty page or one that did not load; open the screen in it again/);
  assert.match(refused(["--within", "#gone"], (reply) => ({ ...reply, data: { ...reply.data, result: { error: "nothing on this page matches --within #gone" } } })).stderr, /: nothing on this page matches --within #gone\n$/);
  assert.match(refused([], (reply) => ({ ...reply, data: { ...reply.data, origin: "data:text/html,private" } })).stdout, /: clean on data:\n$/);
  const tagged = (phoneWidth) => refused(["--tma"], (reply) => ({ ...reply, data: { ...reply.data, result: { ...reply.data.result, phoneWidth } } }));
  assert.equal(tagged(390).status, 0);
  assert.equal(tagged(980).status, 2);
  assert.match(tagged(980).stderr, /laid out 980px wide in a window of 390px: its viewport meta tag is missing or asks for that width/);
  const phoneWidth = asked.slice(asked.indexOf("phoneWidth: ") + "phoneWidth: ".length, asked.lastIndexOf(" }; })()"));
  const drawnAt = (...tags) => new Function("document", `return ${phoneWidth}`)({
    documentElement: { clientWidth: 390 },
    querySelectorAll: (css) => tags.filter((tag) => css.includes(`"${tag.name}"`) && (!css.includes("[content]") || "content" in tag)),
  });
  const viewport = (content) => ({ name: "viewport", content });
  assert.deepEqual([[], [viewport("viewport-fit=cover")], [viewport("width=1024")]].map((tags) => drawnAt(...tags)), [980, 980, 1024]);
  assert.deepEqual([[viewport("width=device-width, initial-scale=1")], [viewport("width=device-width"), { name: "viewport" }], [viewport("initial-scale=.5, minimum-scale=1")], [{ name: "HandheldFriendly", content: "true" }]].map((tags) => drawnAt(...tags)), [390, 390, 390, 390]);
  const closed = check(["--session", "typo"], page([]));
  assert.equal(closed.status, 2);
  assert.match(closed.stderr, /no agent-browser session named typo is open; open the screen in it first/);
  assert.equal(readFileSync(join(dir, "calls"), "utf8"), "--json session list\n");
  assert.equal(check(["--session", "a b"]).status, 2);
  for (const extra of [["page.html"], ["--width", "390"], ["--chrome", "/bin/true"]]) assert.match(check(["--session", "tester-1", ...extra]).stderr, /^usage:/);
  assert.equal(isSafeLocalUiCheckArgs(["--session", "tester-1", "--within", "#send", "--tma", "--json"]), true);
  assert.equal(isSafeLocalUiCheckArgs(["--session", "tester-1", "http://127.0.0.1:6379"]), false);
  assert.equal(isSafeLocalUiCheckArgs(["--within", "#send"]), false);
});

test("devops eval harness enforces distinct judge model (Q29) and --bare + CLAUDE_CONFIG_DIR clean-room isolation (Q30)", () => {
  assert.notEqual(MODEL, DEFAULT_JUDGE_MODEL);
  assert.throws(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-opus-5-5"), /distinct model/);
  assert.doesNotThrow(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-sonnet-5-5"));
  assert.doesNotThrow(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-opus-5-5", { allowSameModel: true }));

  const homeDir = tempDir("tedy-eval-clean-home-");
  const launch = isolatedEvalLaunch({
    homeDir,
    disallowed: "Bash,Edit",
    prompt: "Check deployment config",
    env: { PATH: "/usr/bin", TEDY_PROFILE_DIR: "/leak", ANTHROPIC_API_KEY: "k" },
  });
  assert.equal(launch.env.HOME, homeDir);
  assert.equal(launch.env.CLAUDE_CONFIG_DIR, join(homeDir, ".claude"));
  assert.equal(launch.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  assert.equal(launch.env.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
  assert.equal("TEDY_PROFILE_DIR" in launch.env, false);
  assert.ok(launch.argv.includes("--bare"));
  assert.ok(launch.argv.includes("--setting-sources"));

  const oauthLaunch = isolatedEvalLaunch({
    homeDir,
    disallowed: "Bash,Edit",
    prompt: "Check deployment config",
    env: { PATH: "/usr/bin", ANTHROPIC_AUTH_TOKEN: "tok" },
  });
  assert.equal(oauthLaunch.argv.includes("--bare"), false);
  assert.equal(oauthLaunch.env.CLAUDE_CONFIG_DIR, join(homeDir, ".claude"));
});
