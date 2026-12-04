import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { diffLines, lintChatComment, lintComment, lintDraft, parseDraft } from "../lib/draft-lint.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REAL = [
  { path: "src/cart/cart-store.ts", line: 120, body: "Toast đang là câu chung, chưa đúng copy PRD ạ.\n\nPRD EPIC 03 · UC_CT_04 BR2:\n> BR2 (Toast): \"{Item} added to your cart\", or \"{Item} is out of stock\"." },
  { path: "src/cart/components/cart-sheet.tsx", line: 88, body: "Sheet đóng trước khi gọi API, nên lỗi thì chỉ còn toast ạ.\n\nPRD EPIC 03 · UC_CT_04 Error States:\n> Backend unavailable → retry line in the sheet; the cart stays as it was." },
  { path: "src/checkout/lib/pay-gate.ts", line: 29, body: "FE coi thẻ quà tặng là một bước chặn, trong khi PRD không tính đây là bước chặn ạ.\n\nPRD EPIC 05 · UC_PY_03 BR1:\n> Nothing else blocks a payment — no per-order limit, no store-wide ceiling." },
  { path: "src/settings/components/settings-store-handover-sheet.tsx", line: 62, body: "Hint đang ghi \"The owner decides.\", PM đã chốt dùng \"shop\" thay \"store\" cho toàn app ạ.\n\nPRD EPIC 09 · UC_ST_08 step 1:\n> The shop decides." },
  { path: "src/orders/hooks/use-order-totals.ts", line: 40, body: "BE dev chưa trả `paidAmount` / `paidFormatted`, nên đơn nào cũng hiện \"Unpaid\", kể cả đơn đã trả ạ." },
];

const draft = (comments, header = "# PR #703: comment line by line (head 22288559)") =>
  `${header}\n\n${comments.map((comment, index) => `## ${index + 1}. \`${comment.path}:${comment.line}\`\n\n${comment.body}\n\n---\n`).join("\n")}`;

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,4 +10,5 @@ export function a() {",
  " const x = 1;",
  "-const y = 2;",
  "+const y = 3;",
  "+const z = 4;",
  " return x;",
  "\\ No newline at end of file",
  "diff --git a/src/gone.ts b/src/gone.ts",
  "--- a/src/gone.ts",
  "+++ /dev/null",
  "@@ -1,1 +0,0 @@",
  "-old",
].join("\n");

test("real comments written after the last style correction lint clean", () => {
  for (const comment of REAL) assert.deepEqual(lintComment(comment.body, "vi"), [], comment.body);
});

test("parseDraft reads the header, sections and bodies, and accepts the older em dash header", () => {
  const parsed = parseDraft(draft(REAL.slice(0, 2)));
  assert.equal(parsed.pr, 703);
  assert.equal(parsed.sha, "22288559");
  assert.deepEqual(parsed.comments.map((comment) => `${comment.index} ${comment.path}:${comment.line}`), ["1 src/cart/cart-store.ts:120", "2 src/cart/components/cart-sheet.tsx:88"]);
  assert.equal(parsed.comments[1].body, REAL[1].body);
  assert.equal(parseDraft(draft(REAL.slice(0, 1), "# PR #697 — comment line by line (head da61282d)")).pr, 697);
});

test("diffLines maps new-file line numbers of added and context lines", () => {
  const lines = diffLines(DIFF);
  assert.deepEqual([...lines.get("src/a.ts")], [10, 11, 12, 13]);
  assert.equal(lines.has("src/gone.ts"), false);
});

test("each broken shape is reported", () => {
  const cases = [
    ["Thiếu helper.", /end with "ạ\."/],
    ["Nút sai copy. Toast cũng sai ạ.", /one sentence/],
    ["Anh ơi, nút đang sai ạ.", /opener/],
    ["Nút đang sai ạ.\n\n```ts\nconst a = 1;\n```", /code block/],
    ["Nút đang sai ạ.\n\nPRD EPIC 9 · UC_SW_08 step 3:\n> button Ask the group.", /PRD header/],
    ["Nút đang sai ạ.\n\nPRD EPIC 09 · UC_SW_08 step 3:\nbutton Ask the group.", /followed by a "> " quote/],
    ["Nút đang sai ạ.\n\nNên đổi thành Ask the group.", /only a PRD block/],
    ["Nút đang hiện 家族 ạ.", /non-Latin/],
    [`${"Nút đang sai ".repeat(40)}ạ.`, /360/],
  ];
  for (const [body, pattern] of cases) assert.ok(lintComment(body, "vi").some((problem) => pattern.test(problem)), body);
});

test("non-Latin text inside backticks and PRD symbols are allowed", () => {
  assert.deepEqual(lintComment("Key `家族.title` chưa có trong locale vi ạ.", "vi"), []);
  assert.deepEqual(lintComment("PRD ghi khác ạ.\n\nPRD EPIC 08 · UC_MB_S01 BR5:\n> One Owner — always → never two · ok.", "vi"), []);
});

test("a PRD header without an epic, PRD · <id> <locator>:, cites a PRD that is one document, and the lint names both forms", () => {
  assert.deepEqual(lintComment("The total ignores refunds.\n\nPRD · FR-12 rule 2:\n> Refunds lower the total.", "en"), []);
  for (const header of ["PRD · FR-12:", "PRD FR-12 rule 2:", "PRD ·FR-12 rule 2:", "PRD EPIC · FR-12 rule 2:"]) {
    const problems = lintComment(`The total ignores refunds.\n\n${header}\n> Refunds lower the total.`, "en");
    assert.ok(problems.includes(`PRD header must read "PRD EPIC <nn> · <id> <locator>:" or, for a PRD not split by epic, "PRD · <id> <locator>:", got "${header}"`), `${header}: ${problems.join(" | ")}`);
  }
});

test("a PRD header takes any id token after the epic, so a PRD without UC ids can be cited", () => {
  assert.deepEqual(lintComment("The total ignores refunds.\n\nPRD EPIC 03 · FR-12 rule 2:\n> Refunds lower the total.", "en"), []);
  assert.ok(lintComment("The total ignores refunds.\n\nPRD EPIC 03 · FR-12:\n> Refunds lower the total.", "en").some((problem) => /PRD header must read "PRD EPIC <nn> · <id> <locator>:"/.test(problem)));
  assert.ok(lintComment("The total ignores refunds.\n\nPRD EPIC 3 · FR-12 rule 2:\n> Refunds lower the total.", "en").some((problem) => /PRD header/.test(problem)));
});

test("lintDraft checks every location against the diff and points to the full path", () => {
  const text = draft([
    { path: "src/a.ts", line: 12, body: "Giá trị đang là 3 ạ." },
    { path: "src/a.ts", line: 30, body: "Dòng này ngoài diff ạ." },
    { path: "a.ts", line: 11, body: "Đường dẫn rút gọn ạ." },
  ]);
  const { problems } = lintDraft(text, DIFF, "vi");
  assert.deepEqual(problems.map((problem) => problem.index), [2, 3]);
  assert.match(problems[0].problem, /not in the PR diff/);
  assert.match(problems[1].problem, /src\/a\.ts/);
});

test("lintDraft asks new drafts to use the colon header", () => {
  const { problems } = lintDraft(draft([{ path: "src/a.ts", line: 12, body: "Giá trị đang là 3 ạ." }], "# PR #1 — comment line by line (head abcdef12)"), DIFF, "vi");
  assert.ok(problems.some((problem) => /header/.test(problem.problem)));
});

test("the first clean lint freezes the original once, so a later edit by the user cannot move the draft's PR or head", async () => {
  const { readFileSync } = await import("node:fs");
  const { snapshotOnce, snapshotPath } = await import("../lib/draft-lint.mjs");
  const dir = tempDir("tedy-snap-");
  const first = snapshotOnce("/w/plans/reports/review-x.md", "original", dir);
  assert.equal(first, snapshotPath("/w/plans/reports/review-x.md", dir));
  assert.equal(snapshotOnce("/w/plans/reports/review-x.md", "edited by the user", dir), null);
  assert.equal(readFileSync(first, "utf8"), "original");
});

test("chat comments: Figma opens with a handle, Doc tags nobody, both stay short and plain", async () => {
  const { lintChatComment } = await import("../lib/draft-lint.mjs");
  assert.deepEqual(lintChatComment('@designer.lan Hint đổi "The team votes on it." thành "The group votes on it." nha', "figma", "vi"), []);
  assert.deepEqual(lintChatComment("Thêm 1 ý ở UC_LG_01 BR8: e đang hiểu là gồm cả 2, a xác nhận giúp e nha", "doc", "vi"), []);
  assert.ok(lintChatComment("Hint đổi thành group nha", "figma", "vi").some((problem) => /@handle/.test(problem)));
  assert.ok(lintChatComment("@pm_minh chốt giúp e nha", "doc", "vi").some((problem) => /tags nobody/.test(problem)));
  assert.ok(lintChatComment(`@a ${"x ".repeat(400)}`, "figma", "vi").some((problem) => /600/.test(problem)));
  assert.ok(lintChatComment("@a Anh ơi xem giúp e", "figma", "vi").some((problem) => /openers/.test(problem)));
});

test("a PR comment refuses a Markdown image, a bare @handle and credential-shaped text, and keeps code spans, emails and commit shas", () => {
  for (const [body, pattern] of [
    ["The banner shows ![x](https://example.com/a.png) instead of the PRD copy.", /no Markdown image/],
    ["The total ignores refunds, as @minh noted.", /@minh.*backticks/],
    ["@minh the total ignores refunds.", /@minh.*backticks/],
    ["The call sends Bearer abcdefghijklmnopqrstuvwxyz012345 in the URL.", /credential/],
    ["The fixture keeps token: \"s3cr3t-value-123\" in plain text.", /credential/],
    ["The config holds ghp_abcdefghijklmnopqrstuvwxyz0123 in the repo.", /credential/],
  ]) assert.ok(lintComment(body, "en").some((problem) => pattern.test(problem)), body);
  for (const body of [
    "The import of `@scope/pkg` pulls the whole bundle.",
    "The author field still reads ops@example.com instead of the PRD sender.",
    "Commit 0123456789abcdef0123456789abcdef01234567 already moved this check.",
    "The image alt text is missing on the banner.",
  ]) assert.deepEqual(lintComment(body, "en"), [], body);
});

test("a mention or non-Latin text inside a code span of any backtick length is not refused, credential-shaped text is refused even there, and an unclosed backtick hides nothing", () => {
  for (const body of [
    "The guard matches `` @a`b `` in the template.",
    "The label `` 中`文 `` stays in the header.",
  ]) assert.deepEqual(lintComment(body, "en"), [], body);
  for (const body of [
    "The fixture keeps `password: \"Password1\"` in plain text.",
    "The fixture keeps ``token: \"s3cr3t-value-123\"`` in plain text.",
    "The call sends `Bearer abcdefghijklmnopqrstuvwxyz012345` in the URL.",
  ]) assert.ok(lintComment(body, "en").some((problem) => /credential/.test(problem)), body);
  assert.deepEqual(lintChatComment("The label `` 中`文 `` stays in the header.", "doc", "en").filter((problem) => /non-Latin/.test(problem)), []);
  for (const [body, pattern] of [
    ["The `x total ignores refunds, as @minh noted.", /@minh.*backticks/],
    ["The ``fixture` keeps token: \"s3cr3t-value-123\" in plain text.", /credential/],
  ]) assert.ok(lintComment(body, "en").some((problem) => pattern.test(problem)), body);
});

test("English comments follow the English rules: a plain sentence first, no greeting or thanks", () => {
  assert.deepEqual(lintComment("The toast still uses the generic copy, not the PRD wording.", "en"), []);
  assert.deepEqual(lintComment("The total ignores refunds.\n\nPRD EPIC 03 · UC_CT_04 BR2:\n> Refunds lower the total.", "en"), []);
  assert.ok(lintComment("Hi, the total ignores refunds.", "en").some((problem) => /openers/.test(problem)));
  assert.ok(lintComment("The total ignores refunds. Please fix it.", "en").some((problem) => /one sentence/.test(problem)));
  assert.ok(lintComment("The total ignores refunds", "en").some((problem) => /must end with "\."/.test(problem)));
  assert.deepEqual(lintChatComment("@designer.lan Should the hint say shop instead of store?", "figma", "en"), []);
  assert.ok(lintChatComment("@a thanks for the frame", "figma", "en").some((problem) => /openers/.test(problem)));
  assert.throws(() => lintComment("x", "fr"), /no comment rules for language "fr"; supported: vi, en/);
});

test("the default PR comment samples pass the English rules", async () => {
  const { readFileSync } = await import("node:fs");
  const style = readFileSync(new URL("../shared/style/pr-comment.md", import.meta.url), "utf8");
  const bodies = [...style.matchAll(/```markdown\n## \d+\. `[^`]+`\n\n([\s\S]*?)\n```/g)].map((match) => match[1]);
  assert.equal(bodies.length, 4);
  for (const body of bodies) assert.deepEqual(lintComment(body, "en"), [], body);
});

test("with no project map the comment rules follow the profile's chat language", async () => {
  const { spawnSync } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { profileWith, tempDir } = await import("./temp-dir-for-tests.mjs");
  const work = tempDir("tedy-lint-nomap-");
  writeFileSync(join(work, "c.txt"), "@a Anh ơi xem giúp e frame này nha\n");
  const run = (chat) => spawnSync(process.execPath, [new URL("../lib/draft-lint.mjs", import.meta.url).pathname, "figma-comment", "c.txt"], { encoding: "utf8", cwd: work, env: { ...process.env, TEDY_PROFILE_DIR: profileWith({ language: { chat } }), TEDY_STATE_DIR: tempDir("tedy-lint-state-") } });
  const vi = run("vi");
  assert.equal(vi.status, 1);
  assert.match(vi.stdout, /openers/);
  const en = run("en");
  assert.doesNotMatch(en.stdout, /openers/);
  assert.match(en.stdout, /^sources: no project map covers /m);
});

test("Doc and Figma comments speak business: build words, crowded threads and arrows are refused, product words and quoted copy pass", async () => {
  const { lintChatComment } = await import("../lib/draft-lint.mjs");
  const builds = (text) => lintChatComment(text, "doc", "vi").filter((problem) => /business rules/.test(problem));
  assert.match(builds("BE v7 đổi rồi a: đủ phiếu xong mới thêm member")[0], /"BE", "v7"/);
  assert.match(builds("contract mới chưa có bản Tron a")[0], /"contract"/);
  assert.equal(builds("FE đang theo Figma, a chốt nha").length, 1);
  assert.deepEqual(builds("Token Info hiện contract address, network nào thiếu a?"), []);
  assert.deepEqual(builds('Toast ghi "API error" a, mình đổi câu khác nha'), []);
  assert.deepEqual(builds("ví mở thêm chain Tron thì picker hiện gì a?"), []);
  assert.ok(lintChatComment("Description, step 3, step 7, BR1, BR12, Postcondition cần sửa a", "doc", "vi").some((problem) => /6 PRD places/.test(problem)));
  assert.ok(lintChatComment("Admin↔Member vẫn áp ngay a", "doc", "vi").some((problem) => /arrows/.test(problem)));
  assert.ok(lintChatComment("@acme.design Contract mới: duyệt xong Owner còn ký, FE làm theo PRD nha", "figma", "vi").some((problem) => /business rules/.test(problem)));
});

test("a PR diff GitHub refuses as too large is rebuilt from the per-file patches", async () => {
  const { readDiff, diffLines } = await import("../lib/draft-lint.mjs");
  const calls = [];
  const run = (args) => {
    calls.push(args.slice(0, 2).join(" "));
    if (args[0] === "pr") throw Object.assign(new Error("Command failed"), { stderr: "HTTP 406: Sorry, the diff exceeded the maximum number of lines (20000)\nPullRequest.diff too_large" });
    return "+++ b/src/a.ts\n@@ -88,2 +89,3 @@\n ctx\n+added\n ctx\n";
  };
  const lines = diffLines(readDiff(1010, "o/r", run));
  assert.deepEqual(calls, ["pr diff", "api repos/o/r/pulls/1010/files"]);
  assert.ok(lines.get("src/a.ts").has(90));
  assert.throws(() => readDiff(1, "o/r", () => { throw Object.assign(new Error("boom"), { stderr: "HTTP 404" }); }), /boom/);
});

test("every sample in the Doc and Figma style guide passes the lint it teaches", async () => {
  const { lintChatComment } = await import("../lib/draft-lint.mjs");
  const guide = readFileSync(new URL("../shared/style/doc-figma-comment.md", import.meta.url), "utf8");
  const samples = [...guide.matchAll(/### \d+\. (Doc|Figma)[^\n]*\n\n```text\n([\s\S]*?)\n```/g)];
  assert.ok(samples.length >= 4);
  for (const [, channel, text] of samples) assert.deepEqual(lintChatComment(text, channel.toLowerCase(), "en"), [], text);
});

test("a SPEC block quotes a line of the written spec in prd.files under a path:line header", () => {
  const ok = "Ledger đang ghi một bút toán ạ.\n\nSPEC research/docs/adr/0001-ledger.md:5:\n> The ledger is double-entry on Postgres.";
  assert.deepEqual(lintComment(ok, "vi"), []);
  assert.ok(lintComment("Ledger đang sai ạ.\n\nSPEC research/docs/adr/0001-ledger.md:\n> The ledger is double-entry.", "vi").some((problem) => /SPEC header must read "SPEC <path>:<line>:"/.test(problem)));
  assert.ok(lintComment("Ledger đang sai ạ.\n\nSPEC research/docs/adr/0001-ledger.md:5:\nThe ledger is double-entry.", "vi").some((problem) => /followed by a "> " quote/.test(problem)));
});

test("a Doc or Figma comment that carries a credential-shaped value is refused", () => {
  const value = ["gh", "p_", "a1".repeat(18)].join("");
  assert.ok(lintChatComment(`Màn đăng nhập báo lỗi khi dùng khóa ${value} ở bước 2 ạ`, "doc", "vi").some((problem) => /credential-shaped/.test(problem)));
  assert.ok(lintChatComment(`@designer.lan Hint đang hiện ${value} thay vì tên ví nha`, "figma", "vi").some((problem) => /credential-shaped/.test(problem)));
  assert.equal(lintChatComment("Thêm 1 ý ở UC_LG_01 BR8: e đang hiểu là gồm cả 2, a xác nhận giúp e nha", "doc", "vi").some((problem) => /credential-shaped/.test(problem)), false);
});
