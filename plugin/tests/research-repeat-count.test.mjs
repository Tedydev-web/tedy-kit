import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isResearchPrompt, killCrossed, readsAgenda, check, scanTranscript, typedPrompts, weekFacts } from "../lib/research-repeat-count.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const line = (value) => JSON.stringify(value);
const typed = (text, at = "2026-11-17T01:00:00.000Z", extra = {}) => line({ type: "user", entrypoint: "cli", isSidechain: false, timestamp: at, message: { role: "user", content: text }, ...extra });
const readTool = (path) => line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: path } }] } });
const AGENDA = "/k/docs/prior-art/private/agenda.md";

test("research prompts are found in Vietnamese and English, and quality-bar phrasing alone is not research", () => {
  for (const text of ["hãy nghiên cứu thử xem", "tìm hiểu cách các repo lớn làm", "research how others cache prompts", "học hỏi từ cộng đồng và chuyên gia", "is this prior art covered?"]) assert.equal(isResearchPrompt(text), true, text);
  for (const text of ["fix the failing test", "làm theo chuẩn best practices approachs solution nhất có thể", "commit đi"]) assert.equal(isResearchPrompt(text), false, text);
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
    line({ type: "user", entrypoint: "t3-code", timestamp: "2026-11-17T02:00:00.000Z", message: { content: [{ type: "text", text: "research the agenda idea" }, { type: "image" }] } }),
    line({ type: "user", entrypoint: "cli", message: { content: [{ type: "tool_result", content: "research output" }] } }),
    "not json",
  ].join("\n");
  assert.deepEqual(typedPrompts(transcript).map((prompt) => prompt.text), ["nghiên cứu cache", "research the agenda idea"]);
  assert.equal(readsAgenda([typed("x"), readTool(AGENDA)].join("\n")), true);
  assert.equal(readsAgenda([typed("x"), readTool("/k/docs/prior-art/private/index.md")].join("\n")), false);
});

test("scanTranscript reads a transcript file line by line into its cwd, typed prompts and agenda read", async () => {
  const file = join(tempDir("tedy-repeat-scan-"), "s.jsonl");
  writeFileSync(file, [typed("nghiên cứu cache", "2026-11-17T01:00:00.000Z", { cwd: "/w/kit" }), "not json", line({ type: "user", cwd: "/w/other", message: { content: [{ type: "tool_result", content: "x" }] } }), readTool(AGENDA), typed("commit", "2026-11-17T02:00:00.000Z")].join("\n"));
  assert.deepEqual(await scanTranscript(file), { cwd: "/w/kit", prompts: [{ text: "nghiên cứu cache", at: "2026-11-17T01:00:00.000Z" }, { text: "commit", at: "2026-11-17T02:00:00.000Z" }], readAgenda: true });
});

test("weekFacts counts research prompts, sessions that never read the agenda, and re-asks of answered rows", () => {
  const answered = [{ id: "Q07", keywords: ["cache", "ttl"] }];
  const sessions = [
    { prompts: [{ text: "nghiên cứu cache ttl lại đi", at: "2026-11-17T01:00:00.000Z" }, { text: "commit", at: "2026-11-17T01:05:00.000Z" }], readAgenda: false },
    { prompts: [{ text: "research cache ttl", at: "2026-11-17T03:00:00.000Z" }], readAgenda: true },
    { prompts: [{ text: "fix bug", at: "2026-11-17T04:00:00.000Z" }], readAgenda: false },
  ];
  assert.deepEqual(weekFacts(sessions, answered, Date.parse("2026-11-16T00:00:00.000Z")), { research: 2, misses: 1, reasks: 2, sessions: 3 });
  assert.equal(weekFacts(sessions, answered, Date.parse("2026-11-18T00:00:00.000Z")).reasks, 0);
});

test("the kill threshold needs 3 or more misses in each of the last two weeks", () => {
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
  utimesSync(agenda, new Date("2026-11-01T00:00:00Z"), new Date("2026-11-01T00:00:00Z"));
  mkdirSync(join(projects, "-home-x"), { recursive: true });
  for (let i = 0; i < 3; i += 1) writeFileSync(join(projects, "-home-x", `s${i}.jsonl`), typed("nghiên cứu cache ttl", "2026-11-17T01:00:00.000Z"));
  const projectsDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projectsDir, { recursive: true });
  writeFileSync(join(projectsDir, "repeat-kit.json"), JSON.stringify({ name: "repeat-kit", paths: [repo], repos: [{ path: ".", role: "plugin" }], language: { pr_review: "en" }, tracker: false }));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", research: 4, misses: 3, reasks: 1, sessions: 9 })}\n`);
  const deps = { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") };
  assert.equal(await check(["--repo", repo], deps), 0);
  const lines = readFileSync(log, "utf8").trim().split("\n").map((entry) => JSON.parse(entry));
  assert.deepEqual(lines.at(-1), { week: "2026-11-18", research: 3, misses: 3, reasks: 3, sessions: 3 });
  const drafts = readdirSync(join(repo, "plans/drafts"));
  assert.equal(drafts.length, 1);
  assert.match(readFileSync(join(repo, "plans/drafts", drafts[0]), "utf8"), /^agenda kill threshold crossed/);
  assert.equal(await check([], deps), 2);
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
  for (let i = 0; i < 3; i += 1) writeFileSync(join(projects, "-x", `kit${i}.jsonl`), typed("nghiên cứu cache", "2026-11-17T01:00:00.000Z", { cwd: repo }));
  writeFileSync(join(projects, "-x", "unmapped.jsonl"), typed("nghiên cứu cache", "2026-11-17T01:00:00.000Z", { cwd: "/nowhere/mapped" }));
  const log = join(tempDir("tedy-repeat-state-"), "research-repeat.jsonl");
  writeFileSync(log, `${JSON.stringify({ week: "2026-11-11", research: 4, misses: 4, reasks: 0, sessions: 9 })}\n`);
  const deps = { projectsRoot: projects, logFile: log, now: () => Date.parse("2026-11-18T00:00:00Z") };
  assert.equal(await check(["--repo", repo, "--since", "2026-11-01"], deps), 0);
  assert.deepEqual(JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)), { week: "2026-11-18", research: 4, misses: 4, reasks: 0, sessions: 4 });
  assert.equal(existsSync(join(repo, "plans/drafts")), false);
  assert.equal(await check(["--repo", repo, "--since", "18/11"], deps), 2);
});
