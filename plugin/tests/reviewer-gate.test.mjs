import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isReviewer, reviewerVerdict } from "../gates/reviewer-gate.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const decision = (command) => reviewerVerdict(command, "/repo").decision;

test("only the kit's reviewer subagent is checked, on Bash and on Monitor", () => {
  assert.equal(isReviewer({ tool_name: "Bash", agent_type: "tedy:reviewer" }), true);
  assert.equal(isReviewer({ tool_name: "Monitor", agent_type: "tedy:reviewer" }), true);
  assert.equal(isReviewer({ tool_name: "Monitor", agent_type: "Explore" }), false);
  for (const input of [{ tool_name: "Bash", agent_type: "Explore" }, { tool_name: "Bash", agent_type: "other:reviewer" }, { tool_name: "Bash" }, { tool_name: "Read", agent_type: "tedy:reviewer" }]) assert.equal(isReviewer(input), false, JSON.stringify(input));
});

test("reads of the repository, its history, the PR and the kit's read scripts pass", () => {
  for (const command of [
    "git -C /repo log --oneline -5",
    "git --no-pager diff origin/dev...HEAD -- src/a.ts",
    "git show abc123:src/a.ts | head -50",
    "cd /repo && git blame -L 10,20 src/a.ts",
    "git log -L 10,20:src/a.ts",
    "git grep -n -w -F 'total' origin/dev",
    "git log 2>/dev/null | wc -l",
    "rg -n -F --no-ignore-global 'name' src",
    "grep -rn total src | sort | uniq -c",
    "find src -name '*.ts' -type f",
    "fd -e ts src",
    "sed -n '10,40p' src/a.ts",
    "cat src/a.ts && ls -la src",
    "gh pr view 712 --json body,headRefOid",
    "gh -R o/r pr view 712 --json body",
    "gh pr view 712 --repo o/r",
    "git check-ignore -q .env",
    `cd ${SCRIPTS}.. && node scripts/project-map.mjs resolve`,
    "gh pr diff 712",
    "gh api repos/o/r/pulls/712/files --paginate",
    "gh api -X GET repos/o/r/pulls/712/comments",
    `node ${SCRIPTS}prd-section.mjs find 'UC-3'`,
    `node ${SCRIPTS}project-map.mjs resolve`,
    `node ${SCRIPTS}review-calibration.mjs match --base 1234567 --head 89abcde`,
    `node ${SCRIPTS}review-calibration.mjs stale`,
    `node ${SCRIPTS}review-calibration.mjs trust`,
    `node ${SCRIPTS}review-calibration.mjs match --source "prd:UC_AB_01 BR2; figma:12:34"`,
    `node ${SCRIPTS}figma-read.mjs text 3846:8503`,
    `node ${SCRIPTS}figma-read.mjs style 3846:8503`,
    `node ${SCRIPTS}figma-read.mjs props 3846:8503 --version 2283`,
    `node ${SCRIPTS}domain-check.mjs scan --base 1234567 --head 89abcde`,
  ]) assert.equal(decision(command), "allow", command);
});

test("writes, publishes, code execution and hidden commands are refused", () => {
  for (const command of [
    "git commit -m x",
    "git push origin HEAD",
    "git checkout -b x",
    "git branch x",
    "git -c core.pager=sh log",
    "git diff --output=/tmp/x",
    "git diff --ext-diff",
    "gh pr review 712 --approve",
    "gh pr comment 712 -b hi",
    "gh api -X POST repos/o/r/issues",
    "gh api repos/o/r/issues -f title=x",
    "gh api graphql -f query=q",
    "gh api /graphql",
    "echo hi > notes.txt",
    "cat a >> b",
    "rm -rf src",
    "touch x",
    "npm test",
    "node -e 1",
    "node /tmp/evil.mjs",
    `node ${SCRIPTS}project-map.mjs discover`,
    `node ${SCRIPTS}review-calibration.mjs stamp --base 1234567 --head 89abcde`,
    `node ${SCRIPTS}review-calibration.mjs record --kind dismissal --title t --trigger a/** --decision d --source s`,
    `node ${SCRIPTS}lens-yield.mjs replies 7 --repo o/r`,
    `node ${SCRIPTS}github-write.mjs post r.md`,
    `node ${SCRIPTS}domain-check.mjs scan --repo /other`,
    "bash -c 'ls'",
    "python3 x.py",
    "find . -delete",
    "find . -exec rm {} ;",
    "fd -x rm",
    "rg --pre=sh x",
    "sed -i s/a/b/ f",
    "sed -n '1w out' f",
    "sort -o out f",
    "ls | xargs rm",
    "git log | tee x",
    "awk '{print}' f",
    "ls $(rm -rf x)",
    "ls `rm -rf x`",
    "FOO=1 git log",
  ]) assert.equal(decision(command), "deny", command);
});

test("plain git fetch from a named remote passes, while curl and unsafe fetch URLs or refspecs are refused", () => {
  for (const command of ["git fetch", "git fetch origin", "git fetch origin pull/712/head", "git fetch --no-tags origin main"]) assert.equal(decision(command), "allow", command);
  for (const command of ["curl -s https://demo.example/page -o /tmp/p-demo.html", "git fetch https://demo.example/repo.git", "git fetch origin +main:main", "git fetch --upload-pack=sh origin"]) assert.equal(decision(command), "deny", command);
});

test("a refusal says what the reviewer may run instead", () => {
  assert.match(reviewerVerdict("git commit -m x", "/repo").reason, /read-only/);
  assert.match(reviewerVerdict("git commit -m x", "/repo").reason, /git commit/);
});

test("the reviewer's prompt names only command forms the gate decides the way the prompt says", () => {
  const section = readFileSync(new URL("../agents/reviewer.md", import.meta.url), "utf8").split("\n## Commands\n")[1]?.split("\n## ")[0] ?? "";
  const bullet = (name) => section.split("\n").find((line) => line.startsWith(`- ${name}:`)) ?? "";
  const quoted = (text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  const runnable = (form) => form.replace("N,Mp", "1,2p").replace("<file>", "f").replace("<dir>", ".");

  const [reads, refused] = bullet("Programs").split("There is no");
  assert.ok(quoted(reads).length > 10 && quoted(refused).length > 3, "the Programs line lists what runs and what does not");
  for (const form of quoted(reads)) assert.equal(decision(runnable(form)), "allow", form);
  for (const form of quoted(refused)) assert.equal(decision(form), "deny", form);

  const [gitReads, gitNote] = bullet("git").split("List branches");
  assert.ok(quoted(gitReads).length > 8, "the git line lists the read subcommands");
  for (const form of quoted(gitReads)) assert.equal(decision(form.startsWith("-") ? `git ${runnable(form)} status` : `git ${form}`), "allow", form);
  const [branches, noBranch] = quoted(gitNote);
  assert.equal(decision(branches), "allow", branches);
  assert.equal(decision(noBranch), "deny", noBranch);

  const scripts = [...bullet("node").matchAll(/([\w-]+\.mjs) ([a-z|-]+)/g)].flatMap(([, name, subs]) => subs.split("|").map((sub) => `node ${SCRIPTS}${name} ${sub}`));
  assert.equal(scripts.length, 20);
  for (const command of scripts) assert.equal(decision(command), "allow", command);
  assert.equal(decision(`node ${SCRIPTS}openproject.mjs get /api/v3/work_packages/1`), "deny");

  for (const command of ["gh pr view 1", "gh pr diff 1", "gh pr list", "gh pr checks 1", "gh issue view 1", "gh issue list", "gh api repos/o/r/pulls/1"]) assert.equal(decision(command), "allow", command);
  for (const command of ["gh api -X POST repos/o/r/issues", "gh api repos/o/r/issues -f title=x"]) assert.equal(decision(command), "deny", command);

  assert.match(bullet("Paths"), /NAME=value/);
  for (const command of ["P=/x/plugin; cat $P/shared/a.md", "cat $(ls)", "cat `ls`", "git diff a b > /tmp/a.diff"]) assert.equal(decision(command), "deny", command);
  for (const command of ["rg -n x src > /dev/null 2>&1", "cat a && ls b; rg x src | head -5"]) assert.equal(decision(command), "allow", command);
});
