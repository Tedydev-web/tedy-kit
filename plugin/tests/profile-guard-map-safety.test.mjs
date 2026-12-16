import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { UNDIFFABLE_TIER_REASON, evaluate } from "../gates/profile-guard-gate.mjs";
import { BASE, DEPLOY, clone } from "./deploy-inventory-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const TRACKER = { type: "github", project: 7 };

function places() {
  const profile = tempDir("tedy-map-guard-profile-");
  const release = tempDir("tedy-map-guard-release-");
  const state = tempDir("tedy-map-guard-state-");
  writeFileSync(join(profile, "config.json"), "{}");
  writeFileSync(join(profile, "rules.md"), "# rules\n");
  mkdirSync(join(profile, "projects", "shop"), { recursive: true });
  const map = join(profile, "projects", "shop.json");
  const before = { ...clone(BASE), repos: [{ path: "fe", role: "FE" }, { path: "api", role: "BE", readonly: true }], tracker: TRACKER, deploy: clone(DEPLOY) };
  writeFileSync(map, `${JSON.stringify(before, null, 2)}\n`);
  writeFileSync(join(profile, "projects", "shop", "review-calibration.md"), "# ledger\n");
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release, state });
  const write = (change) => check("Write", { file_path: map, content: JSON.stringify(change(clone(before))) });
  return { profile, map, check, write };
}

const weakens = (reason, what) => assert.match(reason ?? "", new RegExp(`weakens a project map \\([^)]*${what}`));

test("an Edit that turns a readonly repo writable asks and names the repo", () => {
  const { map, check } = places();
  weakens(check("Edit", { file_path: map, old_string: '"readonly": true', new_string: '"readonly": false' }), "repo api is no longer readonly");
});

test("a Write that drops a readonly repo, the tracker or the deploy block asks", () => {
  const { write } = places();
  weakens(write((map) => ({ ...map, repos: map.repos.slice(0, 1) })), "repo api is no longer readonly");
  weakens(write((map) => ({ ...map, tracker: false })), "the tracker is removed");
  weakens(write((map) => {
    delete map.deploy;
    return map;
  }), "the deploy block is removed");
});

test("edits that keep or strengthen the map's checks pass", () => {
  const { map, check, write } = places();
  assert.equal(check("Edit", { file_path: map, old_string: '"name": "shop"', new_string: '"name": "shop", "description": "the shop"' }), null);
  assert.equal(write((value) => ({ ...value, repos: value.repos.map((repo) => ({ ...repo, readonly: true })) })), null);
  assert.equal(write((value) => ({ ...value, tracker: { ...TRACKER, rules: ["one PR per item"] } })), null);
});

test("Bash that deletes or restores a map's side folder or the projects folder asks", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `rm -rf ${join(projects, "shop")}/` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `rm ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `git -C ${profile} checkout -- projects` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `cat ${join(projects, "shop", "review-calibration.md")}` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} log --oneline -- projects` }), null);
});

test("a destructive command on a folder that holds the maps asks, while reads and the setup commit pass", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `git -C ${profile} reset --hard` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: "git checkout -- ." }, profile), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `rm -rf ${profile}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `mv ${projects} /tmp/elsewhere` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `find ${projects} -name '*.json'` }), null);
  assert.equal(check("Bash", { command: `find ${projects} -name '*.json' -delete` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: "git log --oneline -- projects" }, profile), null);
  assert.equal(check("Bash", { command: `git -C ${profile} add projects/shop.json` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} commit -m "feat: update shop project map"` }), null);
});

test("reads and the profile commit from inside the projects folder pass, so the guard asks only for a command that names a real path there", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `sed -n 1,20p ${join(projects, "shop", "review-calibration.md")}` }), null);
  assert.equal(check("Bash", { command: "node -e 'console.log(1)'" }, projects), null);
  assert.equal(check("Bash", { command: "git add shop/review-calibration.md" }, projects), null);
  assert.equal(check("Bash", { command: `git -C ${profile} stash list` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} stash` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `sed -i s/a/b/ ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `cp /tmp/ledger.md ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
});

test("an Edit or Write that changes or drops an existing tracker value asks and names it, while a new tracker key passes", () => {
  const { write } = places();
  const flowed = (map) => ({ ...map, tracker: { ...TRACKER, flow: { Task: { start: "In progress", merged: "Done" } } } });
  const base = places();
  writeFileSync(base.map, `${JSON.stringify(flowed(JSON.parse(readFileSync(base.map, "utf8"))), null, 2)}\n`);
  weakens(base.check("Edit", { file_path: base.map, old_string: '"merged": "Done"', new_string: '"merged": "Closed"' }), "tracker\\.flow\\.Task\\.merged was \"Done\", now \"Closed\"");
  weakens(base.check("Edit", { file_path: base.map, old_string: '"project": 7', new_string: '"project": 9' }), "tracker\\.project was 7, now 9");
  assert.equal(write((map) => ({ ...map, tracker: { ...TRACKER, flow: { Bug: { start: "Open" } } } })), null);
});

test("an Edit, MultiEdit or Write to a map's side file asks, because roles treat it as settled", () => {
  const { profile, check } = places();
  const ledger = join(profile, "projects", "shop", "review-calibration.md");
  assert.match(check("Edit", { file_path: ledger, old_string: "# ledger", new_string: "# ledger\n- settled" }) ?? "", /side file of a project map/);
  assert.match(check("Write", { file_path: join(profile, "projects", "shop", "devops-standards.md"), content: "# standards\n" }) ?? "", /side file of a project map/);
});

test("project-map.mjs set asks before it changes an existing tracker value, and passes a new one", () => {
  const { profile, check } = places();
  const set = (...args) => check("Bash", { command: `node /k/plugin/scripts/project-map.mjs set shop ${args.join(" ")}` });
  assert.equal(set("tracker.project", "9"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("tracker.project", "7"), null);
  assert.equal(set("tracker.flow.Task", `'{"start":"In progress"}'`), null);
  assert.equal(set("tracker.type", "openproject"), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: "node /k/plugin/scripts/project-map.mjs set ghost tracker.project 9" }), UNDIFFABLE_TIER_REASON);
  assert.ok(profile);
});

test("project-map.mjs set asks before it turns a repo writable or removes the tracker", () => {
  const { check } = places();
  const set = (...args) => check("Bash", { command: `node /k/plugin/scripts/project-map.mjs set shop ${args.join(" ")}` });
  assert.equal(set("repos.1.readonly", "false"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("repos.1", "null"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("tracker", "false"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("repos.1.readonly", "true"), null);
  assert.equal(set("repos.0.branch", "main"), null);
});

test("read-only scripts using two-arg string .replace() pass while Python Path.replace() and os.replace() still ask", () => {
  const { profile, map, check } = places();
  const dir = tempDir("tedy-map-guard-replace-");
  const jsRead = join(dir, "audit-log.mjs");
  writeFileSync(
    jsRead,
    `import { readFileSync } from "node:fs";\nconst raw = readFileSync("/tmp/log.txt", "utf8");\nconsole.log(raw.replace(/infra\\.json/g, "X"), ${JSON.stringify(map)}.replace(/^\\//, ""));\n`,
  );
  const pyStrReplace = join(dir, "audit.py");
  writeFileSync(pyStrReplace, `text = "infra.json"\nprint(text.replace("infra.json", "ok"))\n`);
  const pyPathReplace = join(dir, "overwrite.py");
  writeFileSync(pyPathReplace, `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)})\n`);
  const pyTrailingComma = join(dir, "overwrite-comma.py");
  writeFileSync(pyTrailingComma, `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)},)\n`);
  const pyCommentBypass = join(dir, "overwrite-comment.py");
  writeFileSync(pyCommentBypass, `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)} # , fake\n)\n`);
  const pyOsReplace = join(dir, "overwrite-os.py");
  writeFileSync(pyOsReplace, `import os\nos.replace("/tmp/x", ${JSON.stringify(map)})\n`);
  const blockedScripts = [
    ["os-alias.py", `import os as filesystem\nfilesystem.replace("source", ${JSON.stringify(map)})\n`],
    ["path-alias.py", `from pathlib import Path as File\nFile.replace(File("source"), ${JSON.stringify(map)})\n`],
    ["unknown-receiver.py", `from helper import files\nfiles.replace("source", ${JSON.stringify(map)})\n`],
    ["overwrite-apostrophe.py", `# don't overwrite\nfrom pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)})\n`],
    ["overwrite-fstring.py", `from pathlib import Path\nf"{Path('/tmp/x').replace(${JSON.stringify(map)})}"\n`],
    ["overwrite-nested-fstring.py", `from pathlib import Path\n"".replace("a", f"{Path('/tmp/x').replace(${JSON.stringify(map)})}")\n`],
    ["overwrite-tight-comment.py", `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)}#,1\n)\n`],
    ["overwrite-ident-comment.py", `from pathlib import Path\ntarget = ${JSON.stringify(map)}\nPath("/tmp/x").replace(target#,1\n)\n`],
    ["overwrite-nested-call.py", `from pathlib import Path\n"".replace("", str(Path("/tmp/x").replace(${JSON.stringify(map)})))\n`],
    ["overwrite-unbound-path.py", `from pathlib import Path\nPath.replace(Path("/tmp/x"), ${JSON.stringify(map)})\n`],
    ["overwrite-unbound-posix.py", `from pathlib import PosixPath\nPosixPath.replace(PosixPath("/tmp/x"), ${JSON.stringify(map)})\n`],
    ["overwrite-unbound-win.py", `from pathlib import WindowsPath\nWindowsPath.replace(WindowsPath("/tmp/x"), ${JSON.stringify(map)})\n`],
    ["overwrite-star-args.py", `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)}, *())\n`],
    ["overwrite-star-kwargs.py", `from pathlib import Path\nPath("/tmp/x").replace(${JSON.stringify(map)}, **{})\n`],
  ];
  const allowedScripts = [
    ["read-floor-div.py", `n = 6\ntext = ${JSON.stringify(map)}\nprint(text.replace(${JSON.stringify(map)}, "x" * (n // 2)))\n`],
    ["read-floor-div-count.py", `n = 4\ntext = ${JSON.stringify(map)}\nprint(text.replace(${JSON.stringify(map)}, "ok", n // 2))\n`],
  ];
  assert.equal(check("Bash", { command: `node ${jsRead}` }), null);
  assert.equal(check("Bash", { command: `python3 ${pyStrReplace}` }), null);
  assert.equal(check("Bash", { command: `python3 ${pyPathReplace}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `python3 ${pyTrailingComma}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `python3 ${pyCommentBypass}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `python3 ${pyOsReplace}` }), UNDIFFABLE_TIER_REASON);
  for (const [name, source] of blockedScripts) {
    const file = join(dir, name);
    writeFileSync(file, source);
    assert.equal(check("Bash", { command: `python3 ${file}` }), UNDIFFABLE_TIER_REASON, name);
  }
  for (const [name, source] of allowedScripts) {
    const file = join(dir, name);
    writeFileSync(file, source);
    assert.equal(check("Bash", { command: `python3 ${file}` }), null, name);
  }
  assert.ok(profile);
});
