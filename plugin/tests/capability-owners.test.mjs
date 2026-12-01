import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(PLUGIN, path), "utf8");
const pages = (dir) => readdirSync(join(PLUGIN, dir), { recursive: true }).filter((path) => path.endsWith(".md") && !path.includes("evals/")).map((path) => `${dir}/${path}`);
const ROLE_SKILLS = ["pm", "dev", "review-pr", "tester", "devops", "reconcile", "setup"].map((role) => `skills/${role}/SKILL.md`);

const CAPABILITIES = [
  { owner: "shared/setup-flow.md", users: ROLE_SKILLS },
  { owner: "shared/source-access.md", users: ["skills/dev/SKILL.md", "skills/review-pr/SKILL.md", "skills/reconcile/SKILL.md", "skills/tester/SKILL.md", "agents/reviewer.md"] },
  { owner: "shared/reconcile-flow.md", users: ["skills/reconcile/SKILL.md", "skills/dev/SKILL.md", "skills/pm/SKILL.md", "skills/review-pr/SKILL.md", "agents/reviewer.md"], signature: "the frontend follows the backend and contract" },
  { owner: "shared/app-run.md", users: ["skills/dev/SKILL.md", "skills/tester/SKILL.md", "skills/review-pr/references/checkout.md", "shared/reconcile-flow.md", "skills/devops/references/operate.md", "agents/test-runner.md"], signature: "rev-parse --path-format=absolute --git-common-dir" },
  { owner: "shared/scripted-checks.md", users: ["skills/dev/SKILL.md", "skills/review-pr/references/checkout.md"], signature: "format script in check mode" },
  { owner: "shared/reviewer-reply.md", users: ["skills/dev/SKILL.md", "skills/review-pr/SKILL.md", "skills/devops/SKILL.md", "shared/reconcile-flow.md"] },
  { owner: "shared/standing-decisions.md", users: ["skills/review-pr/references/stack-checks.md", "skills/pm/SKILL.md", "skills/reconcile/SKILL.md", "skills/dev/references/rebut.md", "agents/reviewer.md"] },
  { owner: "shared/status-flow.md", users: ["skills/dev/SKILL.md", "skills/pm/SKILL.md", "skills/review-pr/references/status-after-merge.md"] },
  { owner: "shared/decision-points.md", users: ROLE_SKILLS },
];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

for (const { owner, users, signature } of CAPABILITIES) {
  test(`every page that uses ${owner} points at it by its plugin path`, () => {
    const pointer = new RegExp(`(\\$\\{CLAUDE_PLUGIN_ROOT\\}|<plugin>)/${escape(owner)}`);
    for (const user of users) assert.match(read(user), pointer, user);
  });
  if (signature) {
    test(`only ${owner} states its rules; other pages point at it`, () => {
      const restating = [...pages("skills"), ...pages("agents"), ...pages("shared")].filter((page) => page !== owner && read(page).includes(signature));
      assert.deepEqual(restating, []);
    });
  }
}

test("the README lists every shared capability with its owner page", () => {
  const readme = readFileSync(join(PLUGIN, "..", "README.md"), "utf8");
  const section = readme.slice(readme.indexOf("## Roles"), readme.indexOf("## Trackers"));
  for (const { owner } of CAPABILITIES) assert.match(section, new RegExp(`^\\| [^|]+ \\| \`${escape(owner)}\``, "m"), owner);
});
