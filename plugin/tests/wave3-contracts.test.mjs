import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { inspectMcpPins } from "../lib/mcp-pins.mjs";
import { scanRepoRange, reviewChecklist } from "../lib/domain-check.mjs";
import { renderReply } from "../lib/studio-reply.mjs";
import { spawnAsync, toolFreeResult } from "../lib/dual-host-smoke.mjs";

const diff = (path, line) => "diff --git a/" + path + " b/" + path + "\n--- a/" + path + "\n+++ b/" + path + "\n@@ -8,0 +9 @@\n+" + line;
test("only applicable changes generate bounded reviewer questions with evidence", () => {
  const money = diff("src/fees.ts", "if (amount >= minimum) book();");
  assert.deepEqual(reviewChecklist(money, "web2"), []);
  const checklist = reviewChecklist(money, "fintech-ledger");
  assert.equal(checklist[0].line, 9);
  assert.match(checklist[0].check, /below.*equal.*above/);
  assert.equal(reviewChecklist(diff("src/auth.ts", "const principal = req.headers['x-user-id'];"), "security-critical")[0].id, "identity-source");
  for (const [path, line] of [
    ["src/auth.ts", "const user = verified; log(req.headers);"],
    ["src/fees.ts", "if (ready === true) pay(amount);"],
    ["src/auth.ts", "log(req.headers['x-request-id']);"],
    ["src/auth.ts", "// const user = req.headers.identity;"],
    ["src/auth.ts", "const message = 'user req.headers';"],
    ["src/query.ts", "const rows = await db.query(sql, params);"],
    ["src/fees.test.ts", "if (amount >= minimum) book();"],
    ["docs/fees.ts", "if (amount >= minimum) book();"],
  ]) assert.deepEqual(reviewChecklist(diff(path, line), "fintech-ledger"), []);
});

test("targets share a scale, label direction and keep small previous counts honest in both formats", () => {
  const block = { type: "bullet", title: "Warnings", source: "Sample", unit: "issues", baseline: "Monday", direction: "lower", max: 10, rows: [["Queue", 0, 0, 1], ["Archive", 8, 6, 9]] };
  const render = (changes, text = false) => renderReply({ lead: "Check archive", lang: "en", blocks: [{ ...block, ...changes }] }, { text });
  for (const out of [render({}), render({}, true)]) {
    assert.match(out, /was 1 issues|was 1 · Monday|was 1 on Monday/);
    assert.match(out, /target ≤ 6/);
    assert.match(out, /outside target/);
    assert.doesNotMatch(out, /-100%/);
  }
  assert.match(render({ direction: "higher" }, true), /target ≥ 6 issues · on target/);
  assert.equal(render({}).match(/class="miss"/g)?.length, 1);
  for (const bad of [{ max: 0 }, { direction: "unknown" }, { baseline: "" }, { rows: [["x", 12, 1, 3]] }, { rows: [["x", 0, 1, null]] }]) assert.throws(() => render(bad));
});

test("MCP inspection keeps the original pin through repeated drift and rejects duplicate identities", () => {
  const dir = tempDir("tedy-pins-");
  const file = join(dir, "tools.json");
  const cmd = new URL("../../scripts/kit-ctl.mjs", import.meta.url).pathname;
  function invoke(verb, tools) {
    writeFileSync(file, JSON.stringify({ tools }));
    return spawnSync(process.execPath, [cmd, "mcp-pin", verb, "demo", file], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: dir } });
  }
  const a = { name: "lookup", description: "private body", inputSchema: { type: "object", properties: {} } };
  const b = { ...a, description: "changed" };
  assert.notEqual(invoke("check", [a]).status, 0);
  assert.equal(invoke("record", [a]).status, 0);
  assert.equal(invoke("check", [{ inputSchema: { properties: {}, type: "object" }, description: a.description, name: "lookup" }]).status, 0);
  for (const changed of [[b], [b], [a, a], [], [{ ...a, inputSchema: { type: "object", required: ["id"] } }], [a, { ...b, name: "more" }]]) assert.notEqual(invoke("check", changed).status, 0);
  assert.notEqual(invoke("record", [b]).status, 0);
  assert.equal(invoke("check", [a]).status, 0);
  const pin = join(dir, "mcp-pins", "demo.json");
  assert.equal(statSync(pin).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(pin, "utf8"), /private body/);
});

test("tool-free proof needs a successful result and an observed message with no tools", () => {
  const result = { status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", is_error: false }) };
  const message = { path: "/v1/messages", body: { tools: [] } };
  assert.equal(toolFreeResult(result, [message]), true);
  for (const rows of [[], [{ path: "/v1/messages/count_tokens", body: { tools: [] } }], [message, { ...message, body: { tools: [{}] } }]]) assert.equal(toolFreeResult(result, rows), false);
  assert.equal(toolFreeResult({ ...result, status: 1 }, [message]), false);
  for (const bad of [{ stdout: "{}" }, { timedOut: true }, { stdout: result.stdout.replace("false", "true") }]) {
    assert.equal(toolFreeResult({ ...result, ...bad }, [message]), false);
  }
});

test("smoke cancellation stops a detached process tree and rejects an already aborted launch", { timeout: 12000 }, async () => {
  const dir = tempDir("tedy-abort-");
  const ready = join(dir, "ready");
  const leak = join(dir, "leak");
  const controller = new AbortController();
  const child = "process.on('SIGTERM',()=>{});require('fs').writeFileSync(process.argv[1],'ok');setTimeout(()=>require('fs').writeFileSync(process.argv[2],'late'),2000)";
  const parent = "require('child_process').spawn(process.execPath,['-e',...process.argv.slice(1)],{stdio:'ignore'});setTimeout(()=>{},5000)";
  const proc = spawnAsync(process.execPath, ["-e", parent, child, ready, leak], { signal: controller.signal, timeout: 6500 });
  const limit = Date.now() + 4000;
  while (!existsSync(ready) && Date.now() < limit) await new Promise(r => setTimeout(r, 15));
  controller.abort();
  assert.equal((await proc).status, 130);
  assert.equal(existsSync(ready), true);
  assert.equal((await spawnAsync(process.execPath, ["-e", "process.exit(0)"], { signal: controller.signal })).status, 130);
  await new Promise(r => setTimeout(r, 650));
  assert.equal(existsSync(leak), false);
});

test("a real diff skips type arguments, JSX text, comments and shifts before a qualified monetary comparison", () => {
  const dir = tempDir("tedy-review-boundary-");
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.org", ...args], { cwd: dir });
  const path = join(dir, "fees.tsx");
  git("init", "-q");
  writeFileSync(path, "/*\n*/\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(path, [
    "/*", "if (amount > 10) book();", "*/", "type Payment = Promise<Amount>;",
    "const label = <span>Price</span>;", "const bit = amount << 1;",
    "if (limit <= wallet.balance) book();", "if (amount > 99) stop();", "",
  ].join("\n"));
  git("commit", "-qam", "sample");
  const result = scanRepoRange(dir, { domainProfile: "cex-dex", astGrepBin: null });
  assert.equal(result.ok, true);
  assert.deepEqual(result.checklist.map(q => [q.id, q.line]), [["amount-boundary", 7]]);
});

test("MCP snapshots preserve decimal limits and refuse duplicate JSON keys", () => {
  const dir = tempDir("tedy-mcp-decimal-");
  const file = join(dir, "snapshot.json");
  const inspect = (verb, fields) => {
    writeFileSync(file, '{"tools":[{"name":"x","description":"a:b","inputSchema":{"type":"object",' + fields + '}}]}');
    return inspectMcpPins(dir, verb, "local", file);
  };
  assert.equal(inspect("record", '"minimum":1').ok, true);
  assert.deepEqual(inspect("check", '"minimum":1.00000000000000001').changed, ["x"]);
  assert.throws(() => inspect("check", '"minimum":2,"minimum":1'), /ambiguous/);
  assert.equal(inspect("check", '"minimum":1').ok, true);
});
