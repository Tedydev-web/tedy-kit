import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatCodexPreToolOutput } from "../lib/codex-hook.mjs";
import { activeRole, buildCompactionCarryover, decideNudge, hooksLoadedSince, languageReminder, reloadHint } from "../lib/session-hooks.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const prompt = (text) => ({ type: "user", entrypoint: "cli", message: { content: text } });
const say = (text) => ({ type: "assistant", entrypoint: "cli", message: { content: [{ type: "text", text }] } });
const use = (name, input = {}) => ({ type: "assistant", entrypoint: "cli", message: { content: [{ type: "tool_use", name, input }] } });
const result = (text) => ({ type: "user", entrypoint: "cli", message: { content: [{ type: "tool_result", content: text }] } });

test("nudges when the turn ends with a prose question", () => {
  const entries = [prompt("review PR 12"), say("Em đã xong nháp. Anh muốn em đăng các góp ý này lên #656 không?")];
  assert.equal(decideNudge(entries, false).nudge, true);
});

test("nudges on numbered decision lists that end with a question mark", () => {
  const entries = [prompt("x"), say("1. Giữ câu tuyệt đối hay lấy hunk 7?\n2. Rule comment có sửa không?")];
  assert.equal(decideNudge(entries, false).nudge, true);
});

test("reads the reply from the hook input, because the transcript does not hold it yet when Stop fires", () => {
  const entries = [prompt("đổi tên hằng số")];
  assert.equal(decideNudge(entries, false).why, "no-text");
  assert.equal(decideNudge(entries, false, "Anh muốn em đổi tên hằng số thành MAX_WALLET_NAME_LENGTH không?").nudge, true);
  assert.equal(decideNudge(entries, false, "Đã đổi tên và chạy test xanh.").nudge, false);
});

test("does not nudge twice for the same stop", () => {
  assert.equal(decideNudge([prompt("x"), say("Anh chọn cách nào?")], true).nudge, false);
});

test("does not nudge when the turn already asked through AskUserQuestion, including timeouts", () => {
  const entries = [prompt("x"), use("AskUserQuestion", { questions: [] }), result("No response after 600s"), say("Quyết định đang chờ: anh chọn sau nhé?")];
  assert.equal(decideNudge(entries, false).nudge, false);
});

test("a prompt carrying an image opens a new turn, so an earlier AskUserQuestion does not count", () => {
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } };
  const withImage = { type: "user", entrypoint: "cli", message: { content: [{ type: "text", text: "màn này sao?" }, image] } };
  const entries = [prompt("x"), use("AskUserQuestion", { questions: [] }), result("ok"), withImage, say("Anh muốn em sửa màn này không?")];
  assert.equal(decideNudge(entries, false).nudge, true);
});

test("ignores question marks inside code fences and quoted drafts", () => {
  const entries = [prompt("x"), say("Bản nháp:\n> Nút đang là \"Ask the team\" ạ?\n```ts\nconst ok = a ? b : c;\n```\nĐã lưu file nháp.")];
  assert.equal(decideNudge(entries, false).nudge, false);
});

test("does not nudge a plain statement", () => {
  assert.equal(decideNudge([prompt("x"), say("Đã push nhánh và CI xanh.")], false).nudge, false);
});

test("skips non-interactive sessions", () => {
  const entries = [{ ...prompt("x"), entrypoint: "sdk-cli" }, { ...say("Anh muốn tiếp không?"), entrypoint: "sdk-cli" }];
  assert.equal(decideNudge(entries, false).nudge, false);
});

const t3 = (entry) => ({ ...entry, entrypoint: "t3-code" });
const bash = (command) => use("Bash", { command });
const PREVIEW_CMD = "node /p/plugin/scripts/openproject.mjs preview plans/drafts/x-tasks.json --pinned-at plans/reports/pm-x.md 2>&1";
const SUMMARY_CMD = "node /p/plugin/scripts/publish-batch.mjs plans/drafts/x-batch.json --summary 2>&1 | tail -5";
const SHOWS_CMD = 'node /p/plugin/scripts/publish-batch.mjs plans/drafts/x-batch.json --shows "Đăng 1 mục dưới tên anh: 1) OP apply 1 task"';

test("T3 Code sessions get the prose-question nudge too", () => {
  const entries = [prompt("x"), say("Anh muốn em làm tiếp không?")].map(t3);
  assert.deepEqual([decideNudge(entries, false).nudge, decideNudge(entries, false).why], [true, "prose-question"]);
});

test("a turn that previewed a tracker write and ended waiting for a typed ok is told to ask, show and run the publish", () => {
  const entries = [prompt("chỉ cần 1 task thôi"), bash(PREVIEW_CMD), result("create task-x | lint clean"), bash("node /p/plugin/scripts/task-lint.mjs plans/drafts/x-tasks.json"), result("clean"), say("Em đã gộp thành 1 task, chưa tạo, chờ anh \"ok\" để đăng.")].map(t3);
  const decision = decideNudge(entries, false);
  assert.deepEqual([decision.nudge, decision.why], [true, "unpublished-preview"]);
  assert.match(decision.text, /AskUserQuestion/);
  assert.match(decision.text, /send_to_user/);
  assert.match(decision.text, /--shows/);
});

test("a turn that ran the batch summary and stopped is nudged, even with a decision asked in prose mid-reply", () => {
  const entries = [prompt("lên task"), bash(PREVIEW_CMD), result("ok"), bash(SUMMARY_CMD), result("Đăng 3 mục dưới tên anh"), say("Đợi anh duyệt. Ngày bắt đầu em đề xuất 03/12, anh muốn ngày khác thì bảo.\n\n1. Story\n2. Task")].map(t3);
  assert.equal(decideNudge(entries, false).why, "unpublished-preview");
});

test("an AskUserQuestion answered after the preview does not excuse an unrun publish", () => {
  const entries = [prompt("lên task"), bash(SUMMARY_CMD), result("ok"), use("AskUserQuestion", { questions: [] }), result("03/12"), say("Đã cập nhật ngày bắt đầu.")].map(t3);
  assert.equal(decideNudge(entries, false).why, "unpublished-preview");
});

test("a publish that ran, even one the user refused at its prompt, ends the turn without a publish nudge", () => {
  const entries = [prompt("lên task"), bash(PREVIEW_CMD), result("ok"), bash(SUMMARY_CMD), result("ok"), bash(SHOWS_CMD), result("The user doesn't want to proceed with this tool use."), say("Anh đã chặn lệnh đăng; em giữ bản nháp.")].map(t3);
  assert.equal(decideNudge(entries, false).nudge, false);
});

test("a review dry run counts as a preview, the real post as the publish, and shell code run through context-mode is read too", () => {
  const dry = bash("node /p/plugin/scripts/github-write.mjs post plans/drafts/review-1.md --dry-run --repo o/r");
  assert.equal(decideNudge([prompt("x"), dry, result("ok"), say("Đã kiểm bản nháp.")], false).why, "unpublished-preview");
  const post = bash("node /p/plugin/scripts/github-write.mjs post plans/drafts/review-1.md --repo o/r");
  assert.equal(decideNudge([prompt("x"), dry, result("ok"), post, result("posted"), say("Đã đăng.")], false).nudge, false);
  const commentPreview = bash("node /p/plugin/scripts/openproject.mjs comment 123 --body-file plans/drafts/c.md");
  assert.equal(decideNudge([prompt("x"), commentPreview, result("ok"), say("Xong.")], false).why, "unpublished-preview");
  assert.equal(decideNudge([prompt("x"), commentPreview, result("ok"), bash("node /p/plugin/scripts/openproject.mjs comment 123 --body-file plans/drafts/c.md --apply"), result("ok"), say("Đã đăng.")], false).nudge, false);
  const viaCtx = use("mcp__plugin_context-mode_context-mode__ctx_execute", { language: "shell", code: PREVIEW_CMD });
  assert.equal(decideNudge([prompt("x"), viaCtx, result("ok"), say("Xong preview.")], false).why, "unpublished-preview");
});

test("only the current turn counts", () => {
  const entries = [prompt("a"), use("AskUserQuestion"), say("ok"), prompt("b"), say("Anh muốn em làm tiếp không?")];
  assert.equal(decideNudge(entries, false).nudge, true);
});

test("activeRole returns the last tedy skill invoked", () => {
  const entries = [use("Skill", { skill: "ak:plan" }), use("Skill", { skill: "tedy:review-pr" }), use("Skill", { skill: "caveman:caveman" })];
  assert.equal(activeRole(entries), "tedy:review-pr");
  assert.equal(activeRole([use("Skill", { skill: "ak:plan" })]), null);
});

const line = (timestamp, extra) => JSON.stringify({ timestamp, ...extra });
const startup = (timestamp, kind = "startup") => line(timestamp, { type: "attachment", attachment: { type: "hook_success", hookName: `SessionStart:${kind}` } });
const reload = (timestamp) => line(timestamp, { type: "user", message: { content: "<command-name>/reload-plugins</command-name>\n<command-message>reload-plugins</command-message>" } });
const work = (timestamp) => line(timestamp, { type: "assistant", message: { content: [{ type: "text", text: "x".repeat(40) }] } });
const compact = (timestamp) => startup(timestamp, "compact");
const changedAt = Date.parse("2026-10-08T04:38:00Z");

function transcript(lines) {
  const path = join(tempDir("tedy-reload-"), "t.jsonl");
  writeFileSync(path, lines.join("\n") + "\n");
  return path;
}

test("a session started, resumed or reloaded after hooks.json changed has the current hooks", () => {
  assert.equal(hooksLoadedSince(transcript([startup("2026-10-08T01:00:00Z"), work("2026-10-08T04:40:00Z"), startup("2026-10-08T06:56:00Z", "resume"), work("2026-10-08T07:00:00Z")]), changedAt), true);
  assert.equal(hooksLoadedSince(transcript([startup("2026-10-08T01:00:00Z"), reload("2026-10-08T05:00:00Z"), compact("2026-10-08T07:31:00Z")]), changedAt), true);
  assert.equal(hooksLoadedSince(transcript([startup("2026-10-08T05:00:00Z", "fork"), work("2026-10-08T05:01:00Z")]), changedAt), true);
});

test("a compaction is not a reload, so a session last loaded before the change still runs the old hooks", () => {
  const path = transcript([startup("2026-10-08T01:00:00Z"), reload("2026-10-08T03:04:00Z"), work("2026-10-08T05:00:00Z"), compact("2026-10-08T07:31:00Z"), work("2026-10-08T07:33:00Z")]);
  assert.equal(hooksLoadedSince(path, changedAt), false);
  assert.match(reloadHint(path, changedAt), /\/reload-plugins/);
  assert.match(reloadHint(path, changedAt), /2026-10-08T04:38:00\.000Z/);
});

test("the scan reads the transcript backwards in chunks and finds a marker that straddles a chunk boundary", () => {
  const lines = [startup("2026-10-08T01:00:00Z"), startup("2026-10-08T05:00:00Z", "resume"), ...Array.from({ length: 50 }, (_, index) => work(`2026-10-08T06:${String(index).padStart(2, "0")}:00Z`))];
  for (const chunk of [7, 64, 333]) assert.equal(hooksLoadedSince(transcript(lines), changedAt, chunk), true);
  assert.equal(hooksLoadedSince(transcript(lines.slice(2)), changedAt, 64), false);
});

test("no hint when the transcript is missing or the hooks did not change after the last load", () => {
  assert.equal(reloadHint(undefined, changedAt), "");
  assert.equal(reloadHint("/nonexistent/t.jsonl", changedAt), "");
  assert.equal(reloadHint(transcript([startup("2026-10-08T05:00:00Z"), compact("2026-10-08T07:31:00Z")]), changedAt), "");
});

test("a broken profile config or a missing profile is announced at session start, a valid one is not", async () => {
  const { configWarning } = await import("../lib/session-hooks.mjs");
  assert.equal(configWarning(profileWith({ gates: { noComments: true } })), "");
  const missing = join(tempDir("tedy-profile-none-"), "missing");
  assert.equal(configWarning(missing), `tedy: no tedy profile at ${missing}, so every personal gate is off: run /tedy:setup. Tell the user in this reply.`);
  const empty = tempDir("tedy-profile-empty-");
  assert.match(configWarning(empty), /config\.json.*every personal gate is off/s);
  writeFileSync(join(empty, "rules.md"), "# rules\n");
  assert.match(configWarning(empty), /config\.json.*every personal gate is on/s);
  assert.match(configWarning(profileWith({ gates: { noComments: "on" } })), /config\.json.*gates\.noComments must be true, false, "off", "observe" or "enforce".*every personal gate stays on/s);
});

function sessionStartFixture(map = {}) {
  const scratch = tempDir("tedy-session-start-");
  const profile = join(scratch, "profile");
  const work = join(scratch, "work");
  for (const dir of [join(profile, "projects"), join(work, "plans", "drafts")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(profile, "config.json"), "{}");
  writeFileSync(join(profile, "projects", "shop.md"), `# map\n\n\`\`\`json\n${JSON.stringify({ name: "shop", paths: [work], ...map })}\n\`\`\`\n`);
  const hook = (extra = {}) => spawnSync(process.execPath, [new URL("../scripts/session-hooks.mjs", import.meta.url).pathname, "pending-handoffs"], {
    input: JSON.stringify({ cwd: work, source: "startup", session_id: "s-1", ...extra }),
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(scratch, "state"), CLAUDE_CODE_ENTRYPOINT: "cli" },
  });
  return { work, hook };
}

test("the session start lists the drafts waiting on the user and prints no role card, job list or learn line, also for a tedy:<role> agent type and a map that still holds sessions and jobs", () => {
  const fixture = sessionStartFixture({ jobs: true, sessions: [{ name: "PM - Shop", role: "pm" }] });
  const draft = join(fixture.work, "plans", "drafts", "261113-0900-reply.md");
  writeFileSync(draft, "draft\n");
  for (const extra of [{}, { agent_type: "tedy:pm" }]) {
    const out = fixture.hook(extra);
    assert.equal(out.status, 0, out.stderr);
    const notice = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
    assert.match(notice, /^Waiting on the user in this project/m);
    assert.match(notice, /^Waiting on you \(1\):\n1\. draft · today · /m);
    assert.ok(notice.includes(draft), notice);
    assert.doesNotMatch(notice, /cockpit|Role:|Jobs:|card|learn/i);
  }
});

test("the session start hook prints one line telling the user to run /tedy:setup when the profile dir is missing", () => {
  const scratch = tempDir("tedy-session-no-profile-");
  const profile = join(scratch, "no-profile");
  const out = spawnSync(process.execPath, [new URL("../scripts/session-hooks.mjs", import.meta.url).pathname, "pending-handoffs"], {
    input: JSON.stringify({ cwd: scratch, source: "startup", session_id: "s-1" }),
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(scratch, "state"), CLAUDE_CODE_ENTRYPOINT: "cli" },
  });
  assert.equal(out.status, 0, out.stderr);
  const notice = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  assert.equal(notice, `tedy: no tedy profile at ${profile}, so every personal gate is off: run /tedy:setup. Tell the user in this reply.`);
});

test("the Stop nudge pushes a session that asks in prose toward AskUserQuestion", () => {
  const entries = [prompt("x"), say("Anh muốn em đăng các góp ý này không?")];
  assert.equal(decideNudge(entries, false, undefined).nudge, true);
});

test("the agenda line shows outside client projects, finds the agenda through the tedy-kit map, and stays out of client sessions", async () => {
  const { agendaNotice } = await import("../lib/session-hooks.mjs");
  const root = tempDir("tedy-agenda-maps-");
  const kit = join(root, "kit");
  const client = join(root, "client");
  const plain = join(root, "workspace");
  const projects = join(root, "projects");
  for (const dir of [join(kit, "docs/prior-art/private"), client, plain, projects]) mkdirSync(dir, { recursive: true });
  const agenda = join(kit, "docs/prior-art/private/agenda.md");
  const row = (id, status, next) => `| ${id} | q | 261116 | s | ${status} | ${status === "open" ? "-" : "technically-verified"} | ${status === "open" ? "-" : "notes/x.md"} | ${next} | a, b |\n`;
  writeFileSync(agenda, "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n" + row("Q01", "open", "261101") + row("Q02", "open", "release") + row("Q03", "open", "model") + row("Q04", "answered", "release"));
  const map = (name, path) => JSON.stringify({ name, paths: [path], repos: [{ path: ".", role: "app" }], language: { pr_review: "en" }, tracker: false });
  writeFileSync(join(projects, "client.json"), map("client", client));
  assert.equal(agendaNotice(plain, { dir: projects, today: "2026-11-18" }), "", "no tedy-kit map, no line");
  writeFileSync(join(projects, "tedy-kit.json"), map("tedy-kit", kit));
  const line = `Agenda: 3 open, 1 due → ${agenda}`;
  assert.equal(agendaNotice(plain, { dir: projects, today: "2026-11-18" }), line);
  assert.equal(agendaNotice(kit, { dir: projects, today: "2026-11-18" }), line);
  assert.equal(agendaNotice(join(client, "src"), { dir: projects, today: "2026-11-18" }), "");
});

test("the waiting list leaves room for the agenda line inside the block cap", async () => {
  const { BLOCK_CAP, waitingNotice } = await import("../lib/session-hooks.mjs");
  const dir = tempDir("tedy-waiting-cap-");
  mkdirSync(join(dir, "plans/drafts"), { recursive: true });
  for (let i = 0; i < 40; i += 1) writeFileSync(join(dir, "plans/drafts", `${String(i).padStart(2, "0")}-${"x".repeat(150)}.md`), "draft\n");
  const map = { name: "c", paths: [dir], repos: [{ path: ".", role: "app" }] };
  assert.ok(waitingNotice(map, 400).length <= 400);
  assert.ok(waitingNotice(map).length <= BLOCK_CAP);
});

test("languageReminder names the chat language and the fields of a question, and says nothing for English", () => {
  assert.equal(languageReminder("en"), "");
  const reminder = languageReminder("vi");
  assert.match(reminder, /^Chat language: vi\./);
  for (const field of ["AskUserQuestion", "header", "question", "labels", "descriptions"]) assert.ok(reminder.includes(field), field);
});

test("the compact hook restates the chat language with or without an active role, and keeps the role line on a broken config", () => {
  const compacted = (config, entries) =>
    spawnSync(process.execPath, [new URL("../scripts/session-hooks.mjs", import.meta.url).pathname, "role-reminder"], {
      input: JSON.stringify({ source: "compact", session_id: "s-1", transcript_path: transcript(entries.map((entry) => JSON.stringify(entry))) }),
      encoding: "utf8",
      env: { ...process.env, TEDY_PROFILE_DIR: profileWith(config), TEDY_STATE_DIR: tempDir("tedy-language-state-") },
    });
  const role = [use("Skill", { skill: "tedy:dev" })];
  const vietnamese = { language: { chat: "vi" } };
  const ctxOf = (res) => {
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.hookSpecificOutput.hookEventName, "SessionStart");
    return parsed.hookSpecificOutput.additionalContext;
  };
  assert.match(ctxOf(compacted(vietnamese, [say("x")])), /^Chat language: vi\./m);
  const withRole = ctxOf(compacted(vietnamese, role));
  assert.match(withRole, /^Active role before compaction: \/tedy:dev\./m);
  assert.match(withRole, /^Chat language: vi\./m);
  assert.doesNotMatch(ctxOf(compacted({ language: { chat: "en" } }, role)), /Chat language/);
  assert.doesNotMatch(ctxOf(compacted({}, role)), /Chat language/);
  const broken = compacted("{ not json", role);
  assert.equal(broken.status, 0);
  const brokenCtx = ctxOf(broken);
  assert.match(brokenCtx, /^Active role before compaction: \/tedy:dev\./m);
  assert.doesNotMatch(brokenCtx, /Chat language/);
});

test("hook texts print the installed script path, not a placeholder, at session start, after a compaction and in a refusal", () => {
  const scripts = new URL("../scripts", import.meta.url).pathname;
  const profile = profileWith("{ not json");
  const hook = (script, args, input) =>
    spawnSync(process.execPath, [`${scripts}/${script}`, ...args], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile } }).stdout;
  const decided = [askUse("ask-1", ["Q?"]), askResult("ask-1", [["Q?", "A"]])].map((entry) => JSON.stringify(entry));
  const start = hook("session-hooks.mjs", ["pending-handoffs"], { source: "startup", cwd: profile });
  const compacted = hook("session-hooks.mjs", ["role-reminder"], { source: "compact", session_id: "s-9", transcript_path: transcript(decided) });
  const refused = hook("gate-dispatch.mjs", [], { tool_name: "Bash", cwd: profile, tool_input: { command: "echo {} > infra.json" } });
  assert.ok(start.includes(`node ${scripts}/profile.mjs doctor`), start);
  assert.ok(compacted.includes(`node ${scripts}/tedy.mjs session search`), compacted);
  assert.ok(refused.includes(`node ${scripts}/project-map.mjs get|set`), refused);
  assert.equal(formatCodexPreToolOutput({ kind: "deny", reason: "node <plugin>/scripts/outbox.mjs" }).hookSpecificOutput.permissionDecisionReason, `node ${scripts}/outbox.mjs`);
});

const LONG_QUESTION = `P2 của đợt 3: em làm hướng nào tiếp? ${"Kế hoạch 5 dòng của phương án đề xuất và số liệu đọc tay nằm ở tin ngay phía trên. ".repeat(2)}Anh chọn một hướng.`;
const askUse = (id, questions) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions: questions.map((question) => ({ question })) } }] } });
const answeredProse = (pairs) => `Your questions have been answered: ${pairs.map(([question, answer]) => `"${question}"="${answer}"`).join(", ")}. You can now continue with these answers in mind.`;
const askResult = (id, pairs, { structured = true } = {}) => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: answeredProse(pairs) }] },
  ...(structured ? { toolUseResult: { questions: pairs.map(([question]) => ({ question })), answers: Object.fromEntries(pairs) } } : {}),
});
const settledLine = (entries) => buildCompactionCarryover(entries).split("\n").find((line) => line.startsWith("Settled user decisions")) ?? "";

test("the compaction carryover keeps the option the user chose when the question is longer than the answer cut", () => {
  assert.ok(LONG_QUESTION.length > 200);
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), askResult("ask-1", [[LONG_QUESTION, "Reviewer và Figma (Recommended)"]])]);
  assert.match(line, /-> Reviewer và Figma \(Recommended\)/);
});

test("the compaction carryover keeps the chosen option from the prose result when the row has no structured answers", () => {
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), askResult("ask-1", [[LONG_QUESTION, "Duyệt, làm luôn"]], { structured: false })]);
  assert.match(line, /-> Duyệt, làm luôn/);
});

test("the compaction carryover keeps every chosen option of a multi-question ask", () => {
  const second = `${LONG_QUESTION} Câu thứ hai.`;
  const line = settledLine([askUse("ask-1", [LONG_QUESTION, second]), askResult("ask-1", [[LONG_QUESTION, "Nâng lên 8 giờ"], [second, "Subagent chỉ-đọc"]])]);
  assert.match(line, /Nâng lên 8 giờ/);
  assert.match(line, /Subagent chỉ-đọc/);
});

test("the compaction carryover lists a repeated identical decision once", () => {
  const pair = [[LONG_QUESTION, "Sửa carryover (Recommended)"]];
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), askResult("ask-1", pair), askUse("ask-2", [LONG_QUESTION]), askResult("ask-2", pair)]);
  assert.equal(line.split("Sửa carryover (Recommended)").length - 1, 1);
});

test("the compaction carryover never carries a token-shaped answer, structured or prose", () => {
  const tokenShaped = ["gh", "p_", "x".repeat(30)].join("");
  for (const structured of [true, false]) {
    const carry = buildCompactionCarryover([askUse("ask-1", ["Dán giá trị?"]), askResult("ask-1", [["Dán giá trị?", tokenShaped]], { structured })]);
    assert.ok(!carry.includes(tokenShaped));
  }
});

test("the compaction carryover keeps an answer that holds double quotes whole when the row has structured answers", () => {
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), askResult("ask-1", [[LONG_QUESTION, 'Giữ chữ "Top up now" như Figma']])]);
  assert.match(line, /-> Giữ chữ "Top up now" như Figma/);
});

test("the compaction carryover records a timed-out ask as the timeout note, never as a chosen option", () => {
  const timedOut = {
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "ask-1", content: "No response after 600s — the user may be away from keyboard. Proceed using your best judgment based on the context so far." }] },
    toolUseResult: { questions: [{ question: LONG_QUESTION }], answers: {}, afkTimeoutMs: 600000 },
  };
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), timedOut]);
  assert.match(line, /-> No response after 600s/);
});

test("the compaction carryover keeps a later chosen option when an earlier answer alone fills the answer cut", () => {
  const second = `${LONG_QUESTION} Câu thứ hai.`;
  const typed = `Anh gõ tay: ${"làm phần này trước rồi báo lại số liệu cho anh xem. ".repeat(6)}`.trim();
  const line = settledLine([askUse("ask-1", [LONG_QUESTION, second]), askResult("ask-1", [[LONG_QUESTION, typed], [second, "Subagent chỉ-đọc, 4 nguồn mỗi đợt"]])]);
  assert.match(line, /-> Anh gõ tay: làm phần này trước/);
  assert.match(line, /; Subagent chỉ-đọc, 4 nguồn mỗi đợt$/);
  assert.ok(line.split(" -> ")[1].length <= 140);
  assert.match(line, /-> Anh gõ tay: [^;]*…; Subagent chỉ-đọc, 4 nguồn mỗi đợt$/);
});

test("the compaction carryover drops an ask when a multi-question answer holds a token shape, also where the shorter share would cut the token below its shape", () => {
  const tokenShaped = ["gh", "p_", "x".repeat(30)].join("");
  const questions = ["Câu một?", "Câu hai?", "Câu ba?", "Câu bốn?"];
  const filler = "nội dung gõ tay dài hơn phần được chia ".repeat(5).trim();
  const pairs = questions.map((question, index) => [question, index === 1 ? `giá trị là đây nha ${tokenShaped} ${filler}` : filler]);
  const carry = buildCompactionCarryover([askUse("ask-1", questions), askResult("ask-1", pairs)]);
  assert.ok(!carry.includes(tokenShaped.slice(0, 8)));
});

test("the compaction carryover keeps a typed answer of several lines whose first line looks like a host header", () => {
  const line = settledLine([askUse("ask-1", [LONG_QUESTION]), askResult("ask-1", [[LONG_QUESTION, "Duration: 30 ngày\nrồi đếm lại"]])]);
  assert.match(line, /-> Duration: 30 ngày rồi đếm lại$/);
});
