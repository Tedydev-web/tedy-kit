import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { commitFile, git } from "./git-sibling-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const gates = { ...ALL_GATES_ON, ghWrites: false };

function repo({ recipe }) {
  const root = tempDir("tedy-app-run-");
  const main = join(root, "app");
  const projects = join(root, "projects");
  mkdirSync(projects);
  git(root, "init", "-q", "-b", "main", main);
  commitFile(main, "src/a.ts", "export const a = 1;\n");
  if (recipe) {
    mkdirSync(join(main, ".claude/skills/verify"), { recursive: true });
    writeFileSync(join(main, ".claude/skills/verify/SKILL.md"), "# Verify\n");
  }
  return { root, main, projects };
}

function create({ projects }, dir, body) {
  const file = join(dir, "..", `body-${Math.random().toString(36).slice(2)}.md`);
  writeFileSync(file, body);
  return evaluate(`gh pr create --draft --body-file ${file}`, dir, { gates, projectsDir: projects });
}

const VERIFIED = "Fix.\n\n## Verification\n\n- tsc 0, vitest 12/12.\n";

test("a repository with a verify recipe refuses a PR body whose Verification section has no App run line", () => {
  const setup = repo({ recipe: true });
  const refused = create(setup, setup.main, VERIFIED);
  assert.equal(refused.allow, false, JSON.stringify(refused));
  assert.match(refused.reason, /verify recipe/);
  assert.match(refused.reason, /- App run: none: <reason>/);
  assert.equal(create(setup, setup.main, "Fix without any section.\n").allow, false);
});

test("an App run line with what was seen, or with none and a reason, passes", () => {
  const setup = repo({ recipe: true });
  assert.equal(create(setup, setup.main, `${VERIFIED}- App run: opened /vault on :30071, value shows $12.40 (screenshot /tmp/v.png).\n`).allow, true);
  assert.equal(create(setup, setup.main, `${VERIFIED}- App run: none: types only, no runtime surface.\n`).allow, true);
  assert.equal(create(setup, setup.main, `${VERIFIED}- App run:\n`).allow, false);
});

test("the recipe is found from a worktree through the main checkout, and a repository without one is not asked", () => {
  const setup = repo({ recipe: true });
  const worktree = join(setup.root, "wt");
  git(setup.main, "worktree", "add", "-q", "-b", "fix/a", worktree);
  assert.equal(create(setup, worktree, VERIFIED).allow, false);
  const plain = repo({ recipe: false });
  assert.equal(create(plain, plain.main, VERIFIED).allow, true);
});
