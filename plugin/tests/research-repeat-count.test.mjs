import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isResearchPrompt, killCrossed, mergeCopies, readsAgenda, check, scanTranscript, typedPrompts, weekFacts } from "../lib/research-repeat-count.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const line = (value) => JSON.stringify(value);
const typed = (text, at = "2026-11-17T01:00:00.000Z", extra = {}) => line({ type: "user", entrypoint: "cli", isSidechain: false, timestamp: at, message: { role: "user", content: text }, ...extra });
const readTool = (path) => line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: path } }] } });
const AGENDA = "/k/docs/prior-art/private/agenda.md";

test("research prompts are found in Vietnamese and English, and quality-bar phrasing alone is not research", () => {
  for (const text of ["hãy nghiên cứu thử xem", "tìm hiểu cách các repo lớn làm", "research how others cache prompts", "học hỏi từ cộng đồng và chuyên gia", "is this prior art covered?"]) assert.equal(isResearchPrompt(text), true, text);
  for (const text of ["fix the failing test", "làm theo chuẩn best practices approachs solution nhất có thể", "commit đi"]) assert.equal(isResearchPrompt(text), false, text);
});

test("review links and host citations do not supply research intent or re-ask keywords", () => {
  const url = "https://github.com/research/tools/pull/7";
  const quote = "<assistant_citations>\ncache ttl " + url + "\n</assistant_citations>";
  for (const text of ["$tedy-review-pr " + url, "/tedy:review-pr " + url, "[assistant-quote-1] xong " + quote]) {
    assert.equal(isResearchPrompt(text), false, text);
  }
  assert.equal(isResearchPrompt("$tedy-review-pr " + url + " nghiên cứu thêm"), true);
  assert.equal(isResearchPrompt("tham khảo " + url), true);
  assert.equal(isResearchPrompt("https://github.com/example/tools"), true);
  const sessions = [{ prompts: [{ text: "research hooks " + quote }], readAgenda: false }];
  assert.deepEqual(weekFacts(sessions, [{ keywords: ["cache", "ttl"] }]), { research: 1, misses: 1, reasks: 0, sessions: 1 });
});

test("agenda queries count on both hosts only when the command asks for agenda rows", () => {
  const bash = (command) => line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
  const agy = (CommandLine) => line({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command", args: { CommandLine: JSON.stringify(CommandLine) } }] });
  for (const command of ["tedy kb agenda hooks", "cd /kit && node bin/tedy.mjs kb agenda 'app run' --limit 1 | head", "node /k/plugin/scripts/kb-search.mjs agenda cache", "node /k/plugin/scripts/tedy.mjs kb search ttl --kind agenda"]) {
    for (const host of [bash, agy]) assert.equal(readsAgenda(host(command)), true, command);
  }
  for (const command of ["echo 'tedy kb agenda hooks'", "node kb-search.mjs agenda --limit 3", "tedy kb agenda --help", "tedy kb agenda ''", "tedy kb agenda ttl --kind note", "tedy kb search agenda", "node other.mjs kb agenda x", "pwd # tedy kb agenda foo"]) {
    for (const host of [bash, agy]) assert.equal(readsAgenda(host(command)), false, command);
  }
  assert.equal(readsAgenda(typed("tedy kb agenda research")), false);
});

test("typedPrompts keeps the user's typed messages and drops tool results, meta, sidechains, headless runs and system text", () => {
  const transcript = [
    typed("nghiên cứu cache"),
    typed("ignored meta", undefined, { isMeta: true }),
    typed("ignored side", undefined, { isSidechain: true }),
    typed("ignored headless", undefined, { entrypoint: "sdk-cli" }),
    typed("<task-notification>done</task-notification>"),
    typed("This session is being continued from a previous conversation. research", undefined, { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    typed("Act as the research sub-agent for this task. Research task."),
    typed("Context handoff (full_thread_summary): research"),
    typed("Weekly agenda run: research the oldest overdue row"),
    typed("You are in a side chat beside the main thread. Main thread activity: research notes.\n\nUser message:\nhọc hỏi từ cộng đồng", "2026-11-17T01:30:00.000Z"),
    line({ type: "user", entrypoint: "t3-code", timestamp: "2026-11-17T02:00:00.000Z", message: { content: [{ type: "text", text: "research the agenda idea" }, { type: "image" }] } }),
    line({ type: "user", entrypoint: "cli", message: { content: [{ type: "tool_result", content: "research output" }] } }),
    "not json",
  ].join("\n");
  assert.deepEqual(typedPrompts(transcript).map((prompt) => prompt.text), ["nghiên cứu cache", "học hỏi từ cộng đồng", "research the agenda idea"]);
  assert.equal(readsAgenda([typed("x"), readTool(AGENDA)].join("\n")), true);
  assert.equal(readsAgenda([typed("x"), readTool("/k/docs/prior-art/private/index.md")].join("\n")), false);
});

test("scanTranscript reads a transcript file line by line into its cwd, typed prompts and agenda read", async () => {
  const file = join(tempDir("tedy-repeat-scan-"), "s.jsonl");
  writeFileSync(file, [typed("nghiên cứu cache", "2026-11-17T01:00:00.000Z", { cwd: "/w/kit" }), "not json", line({ type: "user", cwd: "/w/other", message: { content: [{ type: "tool_result", content: "x" }] } }), readTool(AGENDA), typed("commit", "2026-11-17T02:00:00.000Z")].join("\n"));
  assert.deepEqual(await scanTranscript(file), { cwd: "/w/kit", prompts: [{ text: "nghiên cứu cache", at: "2026-11-17T01:00:00.000Z" }, { text: "commit", at: "2026-11-17T02:00:00.000Z" }], readAgenda: true });
});

test("scanTranscript keeps a prompt whose text holds a Unicode line separator, and adds the text of an attached file the agent read", async () => {
  const file = join(tempDir("tedy-repeat-attached-"), "s.jsonl");
  const separator = String.fromCharCode(0x2028);
  writeFileSync(file, [
    typed(`ghi chú${separator}nghiên cứu cache`, "2026-11-17T01:00:00.000Z"),
    typed("[File: pasted-text-3.txt; ref=file_1] <t3_context>name: pasted-text-3.txt</t3_context>", "2026-11-17T02:00:00.000Z"),
    line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/h/.t3/userdata/attachments/a-txt.txt" } }, { type: "tool_use", id: "t2", name: "Read", input: { file_path: "/w/kit/README.md" } }] } }),
    line({ type: "user", entrypoint: "t3-code", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "hãy nghiên cứu cộng đồng" }] }, { type: "tool_result", tool_use_id: "t2", content: "research readme" }] } }),
    typed("commit", "2026-11-17T03:00:00.000Z"),
  ].join("\n"));
  const { prompts } = await scanTranscript(file);
  assert.deepEqual(prompts.map((prompt) => prompt.at.slice(11, 13)), ["01", "02", "03"]);
  assert.match(prompts[1].text, /hãy nghiên cứu cộng đồng$/);
  assert.doesNotMatch(prompts[1].text, /research readme/);
  assert.equal(isResearchPrompt(prompts[1].text), true);
});

test("spreadsheet cell text does not turn an attached workbook into a research request", async () => {
  const file = join(tempDir("tedy-repeat-workbook-"), "s.jsonl");
  writeFileSync(file, [
    typed("[File: check sheet.xlsx; ref=file_1] rà chính tả"),
    line({ type: "assistant", message: { content: [{ type: "tool_use", id: "sheet", name: "Bash", input: { command: "inspect /tmp/attachments/sheet.xlsx" } }] } }),
    line({ type: "user", entrypoint: "t3-code", message: { content: [{ type: "tool_result", tool_use_id: "sheet", content: "cộng đồng" }] } }),
    typed("[File: report.xlsx; ref=file_2] nghiên cứu thêm"),
  ].join("\n"));
  const scan = await scanTranscript(file);
  assert.deepEqual(scan.prompts.map(({ text }) => isResearchPrompt(text)), [false, true]);
});

test("mergeCopies folds resumed and forked copies of a session into one, by its first prompt in the window", () => {
  const first = { text: "nghiên cứu cache", at: "2026-11-17T01:00:00.000Z" };
  const second = { text: "commit", at: "2026-11-17T02:00:00.000Z" };
  const fork = { text: "tìm hiểu thêm", at: "2026-11-17T03:00:00.000Z" };
  const merged = mergeCopies([
    { prompts: [first, second], readAgenda: false },
    { prompts: [first, second, fork], readAgenda: true },
    { prompts: [{ text: "nghiên cứu cache", at: "2026-11-17T05:00:00.000Z" }], readAgenda: false },
    { prompts: [], readAgenda: true },
  ]);
  assert.deepEqual(merged, [{ prompts: [first, second, fork], readAgenda: true }, { prompts: [{ text: "nghiên cứu cache", at: "2026-11-17T05:00:00.000Z" }], readAgenda: false }]);
});

test("weekFacts counts research prompts, sessions that never read the agenda, and re-asks of answered rows", () => {
  const answered = [{ id: "Q07", keywords: ["cache", "ttl"] }];
  const sessions = [
    { prompts: [{ text: "nghiên cứu cache ttl lại đi", at: "2026-11-17T01:00:00.000Z" }, { text: "commit", at: "2026-11-17T01:05:00.000Z" }], readAgenda: false },
    { prompts: [{ text: "research cache ttl", at: "2026-11-17T03:00:00.000Z" }], readAgenda: true },
    { prompts: [{ text: "fix bug", at: "2026-11-17T04:00:00.000Z" }], readAgenda: false },
  ];
  assert.deepEqual(weekFacts(sessions, answered), { research: 2, misses: 1, reasks: 2, sessions: 3 });
  assert.equal(weekFacts(sessions, []).reasks, 0);
});

test("the kill threshold needs 3 or more misses in each of the last two weeks", () => {
  assert.equal(killCrossed([{ week: "2026-12-13", v: 2, misses: 6 }, { week: "2026-12-20", v: 3, misses: 3 }]), false, "a stale measurement cannot trigger a new alert");
  assert.equal(killCrossed([{ week: "2026-12-13", v: 3, misses: 6 }, { week: "2026-12-20", v: 3, misses: 3 }]), true);
  assert.equal(killCrossed([{ misses: 3 }, { misses: 4 }]), true);
  assert.equal(killCrossed([{ misses: 5 }, { misses: 2 }]), false);
  assert.equal(killCrossed([{ misses: 9 }]), false);
  assert.equal(killCrossed([{ week: "2026-11-18", misses: 42 }, { week: "2026-11-18", misses: 9 }]), false, "two runs in one week are one week");
  assert.equal(killCrossed([{ week: "2026-11-11", misses: 4 }, { week: "2026-11-18", misses: 42 }, { week: "2026-11-18", misses: 1 }]), false, "the last run of a week counts");
});

test("runs dated less than 14 days after the release date only report", () => {
  const log = [{ week: "2026-11-25", misses: 5 }, { week: "2026-12-02", misses: 5 }, { week: "2026-12-09", misses: 5 }];
  const release = Date.parse("2026-11-18");
  assert.equal(killCrossed(log.slice(0, 1), release), false);
  assert.equal(killCrossed(log.slice(0, 2), release), false, "one counted week is not two");
  assert.equal(killCrossed(log, release), true, "the runs 14 and 21 days after the release count");
  assert.equal(killCrossed(log.slice(0, 2)), true, "no release date means no grace");
});

test("run reads the window's transcripts, appends one line to the log, and writes a stub when the threshold is crossed", async () => {
  const projects = tempDir("tedy-repeat-projects-");
  const repo = tempDir("tedy-repeat-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  const agenda = join(repo, "docs/prior-art/private/agenda.md");
  writeFileSync(agenda, "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n| Q07 | q | 261020 | s | answered | technically-verified | notes/x.md | release | cache, ttl |\n");
  mkdirSync(join(projects, "-home-x"), { recursive: true });
  for (let i = 0; i < 3; i += 1) writeFileSync(join(projects, "-home-x", `s${i}.jsonl`), typed("nghiên cứu cache ttl", `2026-11-17T01:0${i}:00.000Z`));
  writeFileSync(join(projects, "-home-x", "copy.jsonl"), typed("nghiên cứu cache ttl", "2026-11-17T01:00:00.000Z"));
  const projectsDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projectsDir, { recursive: true });
  writeFileSync(join(projectsDir, "repeat-kit.json"), JSON.stringify({ name: "repeat-kit", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", v: 3, research: 4, misses: 3, reasks: 1, sessions: 9 })}\n`);
  const deps = { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") };
  assert.equal(await check(["--repo", repo], deps), 0);
  const lines = readFileSync(log, "utf8").trim().split("\n").map((entry) => JSON.parse(entry));
  assert.deepEqual(lines.at(-1), { week: "2026-11-18", v: 3, research: 3, misses: 3, reasks: 3, sessions: 3, answered: ["Q07"] });
  const drafts = readdirSync(join(repo, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(repo, "plans/drafts", drafts[0]), "utf8"), /^agenda kill threshold crossed/);
  assert.equal(await check([], deps), 2);
});

test("a re-ask is a prompt about a row that the previous run already recorded as answered", async () => {
  const projects = tempDir("tedy-repeat-projects-");
  const repo = tempDir("tedy-repeat-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  const head = "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n";
  writeFileSync(join(repo, "docs/prior-art/private/agenda.md"), `${head}| Q07 | q | 261020 | s | answered | technically-verified | notes/x.md | release | cache, ttl |\n| Q08 | q | 261117 | s | answered | technically-verified | notes/y.md | release | gate, hook |\n`);
  mkdirSync(join(projects, "-x"), { recursive: true });
  writeFileSync(join(projects, "-x", "s.jsonl"), [typed("nghiên cứu cache ttl", "2026-11-17T01:00:00.000Z"), typed("nghiên cứu gate hook", "2026-11-17T02:00:00.000Z")].join("\n"));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", v: 2, research: 0, misses: 0, reasks: 0, sessions: 0, answered: ["Q07"] })}\n`);
  assert.equal(await check(["--repo", repo], { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") }), 0);
  const last = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1));
  assert.equal(last.reasks, 1, "Q08 was answered inside this window, so only the Q07 prompt is a re-ask");
  assert.deepEqual(last.answered, ["Q07", "Q08"]);
});

test("a row reopened because of the re-ask still counts it, and leaves the next snapshot", async () => {
  const projects = tempDir("tedy-repeat-projects-");
  const repo = tempDir("tedy-repeat-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  const head = "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n";
  writeFileSync(join(repo, "docs/prior-art/private/agenda.md"), `${head}| Q07 | q | 261020 | s | open | - | notes/x.md | 261224 | cache, ttl |\n`);
  mkdirSync(join(projects, "-x"), { recursive: true });
  writeFileSync(join(projects, "-x", "s.jsonl"), typed("nghiên cứu cache ttl", "2026-11-17T01:00:00.000Z"));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", v: 2, research: 0, misses: 0, reasks: 0, sessions: 0, answered: ["Q07"] })}\n`);
  assert.equal(await check(["--repo", repo], { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") }), 0);
  const last = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1));
  assert.equal(last.reasks, 1);
  assert.deepEqual(last.answered, []);
});

test("run leaves out sessions whose cwd a client map covers, and writes no stub inside the release grace", async () => {
  const projects = tempDir("tedy-repeat-projects-");
  const repo = tempDir("tedy-repeat-repo-");
  const client = tempDir("tedy-repeat-client-");
  const projectsDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projectsDir, { recursive: true });
  writeFileSync(join(projectsDir, "grace-kit.json"), JSON.stringify({ name: "grace-kit", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  writeFileSync(join(projectsDir, "grace-client.json"), JSON.stringify({ name: "grace-client", paths: [client], repos: [{ path: ".", role: "fe" }], language: { pr_review: "en" }, tracker: false }));
  mkdirSync(join(projects, "-x"), { recursive: true });
  for (let i = 0; i < 3; i += 1) writeFileSync(join(projects, "-x", `client${i}.jsonl`), typed("nghiên cứu cache", "2026-11-17T01:00:00.000Z", { cwd: join(client, "app") }));
  for (let i = 0; i < 3; i += 1) writeFileSync(join(projects, "-x", `kit${i}.jsonl`), typed("nghiên cứu cache", `2026-11-17T02:0${i}:00.000Z`, { cwd: repo }));
  writeFileSync(join(projects, "-x", "unmapped.jsonl"), typed("nghiên cứu cache", "2026-11-17T03:00:00.000Z", { cwd: "/nowhere/mapped" }));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", v: 3, research: 4, misses: 4, reasks: 0, sessions: 9 })}\n`);
  const deps = { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") };
  assert.equal(await check(["--repo", repo, "--since", "2026-11-01"], deps), 0);
  assert.deepEqual(JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)), { week: "2026-11-18", v: 3, research: 4, misses: 4, reasks: 0, sessions: 4, answered: [] });
  assert.equal(existsSync(join(repo, "plans/drafts")), false);
  assert.equal(await check(["--repo", repo, "--since", "18/11"], deps), 2);
});

test("check scans Antigravity brain transcripts for research prompts and read_file agenda hits while skipping subagents", async () => {
  const repo = tempDir("tedy-repeat-agy-repo-");
  mkdirSync(join(repo, "docs/prior-art/private"), { recursive: true });
  const agenda = join(repo, "docs/prior-art/private/agenda.md");
  writeFileSync(agenda, "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n| Q44 | q | 261204 | s | answered | technically-verified | notes/x.md | release | antigravity, hooks |\n");
  const projectsDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projectsDir, { recursive: true });
  writeFileSync(join(projectsDir, "agy-kit.json"), JSON.stringify({ name: "agy-kit", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));

  const brain = join(tempDir("tedy-repeat-agy-brain-"), "brain");
  mkdirSync(join(brain, "hit-session", ".system_generated", "logs"), { recursive: true });
  mkdirSync(join(brain, "hit-session", ".system_generated", "subagents"), { recursive: true });
  writeFileSync(join(brain, "hit-session", ".system_generated", "subagents", "sub-research.json"), "{}");
  mkdirSync(join(brain, "sub-research", ".system_generated", "logs"), { recursive: true });
  mkdirSync(join(brain, "miss-session", ".system_generated", "logs"), { recursive: true });

  writeFileSync(
    join(brain, "hit-session", ".system_generated", "logs", "transcript.jsonl"),
    [
      line({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-11-17T01:00:00.000Z", content: `Command Working Directory: ${repo}\n<user_request>nghiên cứu antigravity hooks</user_request>` }),
      line({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-11-17T01:01:00.000Z", tool_calls: [{ name: "read_file", args: { Path: agenda } }] }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(brain, "miss-session", ".system_generated", "logs", "transcript.jsonl"),
    line({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-11-17T02:00:00.000Z", content: `Command Working Directory: ${repo}\n<user_request>tìm hiểu cộng đồng mở</user_request>` }) + "\n",
  );
  writeFileSync(
    join(brain, "sub-research", ".system_generated", "logs", "transcript.jsonl"),
    line({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-11-17T03:00:00.000Z", content: "research subagent prompt without reading agenda" }) + "\n",
  );

  const log = join(tempDir("tedy-repeat-agy-state-"), "research-repeat.jsonl");
  assert.equal(await check(["--repo", repo], { projectsRoot: tempDir("tedy-repeat-empty-claude-"), agyBrains: [brain], logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") }), 0);
  const last = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1));
  assert.deepEqual(last, { week: "2026-11-18", v: 3, research: 2, misses: 1, reasks: 1, sessions: 2, answered: ["Q44"] });
});
