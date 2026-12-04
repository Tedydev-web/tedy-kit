import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { lintChatComment } from "../lib/draft-lint.mjs";
import { checkItems } from "../lib/doc-comment-file.mjs";
import { prdLocator } from "../lib/prd-section.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";

const OLD_LOCATOR = /\b(?:step \d+|BR\d+[a-z]?|AF\d+|EF\d+|Description|Precondition|Postcondition)\b/g;
const places = (problems) => problems.find((problem) => /PRD places/.test(problem));

test("unset prd.locators counts exactly the places the old fixed vocabulary counted", () => {
  const locator = prdLocator(undefined);
  assert.equal(locator.flags.includes("g"), true);
  const corpus = [
    "Description, step 3, step 7, BR1, BR12, Postcondition cần sửa a",
    "BR2a và AF3, EF10 lệch nhau a",
    "steps 3, BR, xBR1, BR1x, Descriptions, Precondition_x, (Precondition), step 12.",
    "Bước 3 và BR1 ở Description; AF1/EF2 vẫn vậy a",
    "Mô tả không có chỗ nào a",
  ];
  for (const text of corpus) assert.deepEqual(text.match(prdLocator(undefined)) ?? [], text.match(OLD_LOCATOR) ?? [], text);
  assert.deepEqual(prdLocator({ prd: false }).source, locator.source);
  assert.deepEqual(prdLocator({ prd: { doc: "D" } }).source, locator.source);
});

test("prd.locators replaces the PRD label vocabulary of the at-most-three-places check, and an empty list turns the check off", () => {
  const own = prdLocator({ prd: { locators: ["\\bR\\d+\\b", "Quy tắc \\d+"] } });
  assert.match(places(lintChatComment("R1, R2, R3 và Quy tắc 4 cần sửa a", "doc", "vi", own)), /4 PRD places/);
  assert.equal(places(lintChatComment("R1, R2, R3 và Quy tắc 4 cần sửa a", "doc", "vi")), undefined);
  assert.equal(places(lintChatComment("Description, step 3, step 7, BR1 cần sửa a", "doc", "vi", own)), undefined);
  assert.match(places(lintChatComment("Description, step 3, step 7, BR1 cần sửa a", "doc", "vi")), /4 PRD places/);
  const off = prdLocator({ prd: { locators: [] } });
  assert.equal(places(lintChatComment("Description, step 3, step 7, BR1, BR12 cần sửa a", "doc", "vi", off)), undefined);
});

test("a bad prd.locators fails naming the key, and the schema checks its type", () => {
  assert.throws(() => prdLocator({ prd: { locators: "BR\\d+" } }), /prd\.locators must be a list of regular expressions, one per PRD label/);
  assert.throws(() => prdLocator({ prd: { locators: ["BR\\d+", ""] } }), /prd\.locators must be a list of regular expressions, one per PRD label/);
  assert.throws(() => prdLocator({ prd: { locators: ["BR\\d+", "(R"] } }), /prd\.locators\[1\] "\(R" is not a valid regular expression/);
  const bare = { name: "a", paths: ["/w"], repos: [], language: { pr_review: "en" } };
  assert.deepEqual(validateMap({ ...bare, prd: { locators: ["R\\d+"] } }), []);
  assert.deepEqual(validateMap({ ...bare, prd: { locators: "R\\d+" } }).map((finding) => `${finding.status} ${finding.path}`), ["fail prd.locators"]);
});

test("draft-lint doc-comment and the Doc comment file read prd.locators from the map of the working directory", () => {
  const work = tempDir("tedy-locators-work-");
  writeFileSync(join(work, "c.txt"), "R1, R2, R3 và R4 cần sửa a\n");
  const profile = mappedProfile(work, { language: { chat: "vi" } }, { repos: [], language: { pr_review: "vi", doc_figma: "vi" }, prd: { locators: ["\\bR\\d+\\b"] } });
  const run = spawnSync(process.execPath, [new URL("../lib/draft-lint.mjs", import.meta.url).pathname, "doc-comment", "c.txt"], { encoding: "utf8", cwd: work, env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: tempDir("tedy-locators-state-") } });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /4 PRD places in one comment/);
  const item = { epic: "09", where: "R1", group: "A", quote: "Only once here.", comment: "R1, R2, R3 và R4 cần sửa a" };
  const problems = checkItems([item], { "t.9": "Only once here." }, () => "t.9", "vi", prdLocator({ prd: { locators: ["\\bR\\d+\\b"] } }));
  assert.ok(problems.some((problem) => /4 PRD places/.test(problem)), problems.join("\n"));
});

test("explain lists prd.locators with its value", () => {
  const work = tempDir("tedy-locators-explain-");
  const profile = mappedProfile(work, { language: { chat: "en" } }, { repos: [], language: { pr_review: "en" }, prd: { locators: ["\\bR\\d+\\b"] } });
  const run = spawnSync(process.execPath, [new URL("../lib/project-map.mjs", import.meta.url).pathname, "explain", "prd.locators"], { encoding: "utf8", cwd: work, env: { ...process.env, TEDY_PROFILE_DIR: profile } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^prd\.locators: .*PRD's own labels.* = \["\\\\bR\\\\d\+\\\\b"\]$/m);
});
