import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGY_SETTINGS_REASON, REASON, RELEASE_REASON, ROLLBACK_REASON, SETTINGS_REASON, evaluate } from "../gates/profile-guard-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const GATE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "../gates/profile-guard-gate.mjs");

function places() {
  const profile = tempDir("tedy-guard-profile-");
  const release = tempDir("tedy-guard-release-");
  writeFileSync(join(profile, "config.json"), "{}");
  writeFileSync(join(profile, "rules.md"), "# rules\n");
  return { profile, release };
}

test("writes to the profile config or rules and checkouts in the release worktree ask", () => {
  const { profile, release } = places();
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release });
  for (const tool of ["Edit", "Write", "MultiEdit"]) {
    assert.ok(check(tool, { file_path: join(profile, "config.json") }), tool);
    assert.ok(check(tool, { file_path: join(profile, "rules.md") }), tool);
  }
  assert.equal(check("Edit", { file_path: join(profile, "config.json"), old_string: "{}", new_string: '{"gates":{"reviewRuns":"same-repo"}}' }), REASON);
  assert.ok(check("NotebookEdit", { notebook_path: join(profile, "rules.md") }));
  assert.ok(check("Edit", { file_path: "rules.md" }, profile));
  for (const command of [
    `cd ${profile} && jq . config.json > x && mv x config.json`,
    `sed -i s/a/b/ ${join(profile, "rules.md")}`,
    `git -C ${release} checkout v0.0.9`,
    `git -C ${release} switch x`,
    `git -C ${release} reset --hard x`,
    `cd ${release} && git checkout v0.0.9`,
    `git -C ${release} pull`,
  ]) {
    assert.ok(check("Bash", { command }), command);
  }
});

test("shell sent through the context-mode tools is guarded like the same Bash command", () => {
  const { profile, release } = places();
  const check = (tool, tool_input) => evaluate({ tool_name: `mcp__plugin_context-mode_context-mode__${tool}`, tool_input, cwd: "/" }, { profile, release });
  assert.equal(check("ctx_execute", { language: "shell", code: `sed -i s/a/b/ ${join(profile, "rules.md")}` }), REASON);
  assert.equal(check("ctx_execute", { language: "shell", code: "git checkout v0.0.9", cwd: release }), REASON);
  assert.equal(check("ctx_execute_file", { path: "x", language: "shell", code: `git -C ${release} reset --hard x` }), REASON);
  assert.equal(check("ctx_batch_execute", { commands: [{ label: "a", command: "ls" }, { label: "b", command: `cd ${profile} && mv x config.json` }] }), REASON);
  assert.equal(check("ctx_batch", { commands: ["ls", `cd ${profile} && mv x config.json`], queries: ["x"] }), REASON);
  assert.equal(check("ctx_execute", { language: "shell", code: `git -C ${release} status` }), null);
  assert.equal(check("ctx_execute", { language: "python", code: `open(${JSON.stringify(join(profile, "rules.md"))}, "w")` }), null);
});

test("a Monitor command is guarded like the same Bash command", () => {
  const { profile, release } = places();
  const check = (command) => evaluate({ tool_name: "Monitor", tool_input: { command, description: "watch" }, cwd: "/" }, { profile, release });
  assert.equal(check(`sed -i s/a/b/ ${join(profile, "rules.md")}`), REASON);
  assert.equal(check(`git -C ${release} checkout v0.0.9`), REASON);
  assert.equal(check(`git -C ${release} status`), null);
  assert.equal(evaluate({ tool_name: "Monitor", tool_input: { ws: { url: "wss://example.com/feed" }, description: "watch" }, cwd: "/" }, { profile, release }), null);
});

test("reads, other profile files and read-only git in the release worktree pass", () => {
  const { profile, release } = places();
  const check = (tool_name, tool_input) => evaluate({ tool_name, tool_input, cwd: "/" }, { profile, release });
  assert.equal(check("Read", { file_path: join(profile, "config.json") }), null);
  assert.equal(check("Edit", { file_path: join(profile, "projects", "x.md") }), null);
  for (const command of [`git -C ${release} describe --exact-match`, `git -C ${release} fetch --tags`, `git -C ${release} status`, "git checkout main", `ls ${profile}`]) {
    assert.equal(check("Bash", { command }), null, command);
  }
});

function withSettings() {
  const { profile, release } = places();
  const claude = join(tempDir("tedy-guard-home-"), ".claude");
  mkdirSync(claude);
  const settings = join(claude, "settings.json");
  const local = join(claude, "settings.local.json");
  writeFileSync(settings, "{}");
  writeFileSync(local, "{}");
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release, settings });
  return { claude, settings, local, check };
}

test("an edit or write to Claude Code's user settings or settings.local.json asks", () => {
  const { claude, settings, local, check } = withSettings();
  for (const file of [settings, local]) {
    for (const tool of ["Edit", "Write", "MultiEdit"]) assert.equal(check(tool, { file_path: file }), SETTINGS_REASON, `${tool} ${file}`);
  }
  assert.equal(check("Write", { file_path: "settings.local.json" }, claude), SETTINGS_REASON);
  const script = join(tempDir("tedy-guard-script-"), "write-settings.mjs");
  writeFileSync(script, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(settings)}, "{}");\n`);
  const pyScript = join(tempDir("tedy-guard-script-"), "write-settings.py");
  writeFileSync(pyScript, `import os\nopen(os.path.join(${JSON.stringify(claude)}, "settings.local.json"), "w")\n`);
  for (const command of [
    `sed -i s/a/b/ ${settings}`,
    `sed -i.bak 's/"ask"/"allow"/' ${local}`,
    `echo {} > ${settings}`,
    `echo {} >${local}`,
    `jq . x >> ${settings}`,
    `jq . x 1>${settings}`,
    `cp /tmp/x ${settings}`,
    `mv /tmp/x ${local}`,
    `cp /tmp/settings.json ${claude}/`,
    `install -m 600 /tmp/settings.local.json ${claude}`,
    `ln -sf /tmp/x ${settings}`,
    `cd ${claude} && sed -i s/a/b/ settings.local.json`,
    `tee ${settings} < /tmp/x`,
    `dd if=/tmp/x of=${settings}`,
    `node -e 'require("fs").writeFileSync(${JSON.stringify(settings)}, "{}")'`,
    `python3 -c "open('${local}', 'w').write('{}')"`,
    `node ${script}`,
    `python3 ${pyScript}`,
  ]) {
    assert.equal(check("Bash", { command }), SETTINGS_REASON, command);
  }
});

test("the home-relative spellings of ~/.claude/settings.json ask, in shell and in inline or context-mode code", () => {
  const { profile, release } = places();
  const settings = join(homedir(), ".claude", "settings.json");
  const check = (tool_name, tool_input) => evaluate({ tool_name, tool_input, cwd: "/" }, { profile, release, settings });
  for (const command of [
    "sed -i s/a/b/ ~/.claude/settings.json",
    "echo {} > $HOME/.claude/settings.json",
    'echo {} > "${HOME}/.claude/settings.local.json"',
    "cd ~/.claude && cp /tmp/x settings.json",
    "dd if=/tmp/x of=$HOME/.claude/settings.json",
    `node -e 'const { join } = require("path"); require("fs").writeFileSync(join(require("os").homedir(), ".claude", "settings.json"), "{}")'`,
    `python3 -c "import pathlib; pathlib.Path.home().joinpath('.claude/settings.local.json').write_text('{}')"`,
  ]) {
    assert.equal(check("Bash", { command }), SETTINGS_REASON, command);
  }
  const ctx = (tool, tool_input) => check(`mcp__plugin_context-mode_context-mode__${tool}`, tool_input);
  assert.equal(ctx("ctx_execute", { language: "shell", code: "sed -i s/a/b/ ~/.claude/settings.json" }), SETTINGS_REASON);
  assert.equal(ctx("ctx_execute", { language: "javascript", code: `require("fs").writeFileSync(require("os").homedir() + "/.claude/settings.json", "{}")` }), SETTINGS_REASON);
  assert.equal(ctx("ctx_execute_file", { path: "/tmp/x", language: "python", code: `open(os.path.expanduser("~/.claude/settings.local.json"), "w")` }), SETTINGS_REASON);
});

test("the kit's own publish-approval write keeps its existing ask, and unrelated settings files, reads and kit scripts pass", () => {
  const { profile, release } = places();
  const settings = join(homedir(), ".claude", "settings.json");
  const check = (tool_name, tool_input) => evaluate({ tool_name, tool_input, cwd: "/" }, { profile, release, settings });
  assert.equal(check("Bash", { command: "node ~/Documents/workspace/tedy-kit-release/plugin/scripts/profile.mjs publish-approval ask" }), REASON);
  assert.equal(check("Read", { file_path: settings }), null);
  assert.equal(check("mcp__plugin_context-mode_context-mode__ctx_execute", { language: "python", code: "print(open('/repo/notes/settings.json').read())" }), null);
  const scripts = join(dirname(fileURLToPath(import.meta.url)), "../scripts");
  for (const command of [
    "sed -i s/a/b/ /repo/.claude/settings.json",
    "cd /repo && cp /tmp/x .claude/settings.local.json",
    'git commit -m "explain ~/.claude/settings.json"',
    "node -e 'console.log(1)'",
    `node ${join(scripts, "profile.mjs")} doctor`,
    ...readdirSync(scripts).filter((name) => name.endsWith(".mjs")).map((name) => `node ${join(scripts, name)} --help`),
    `node ${join(dirname(fileURLToPath(import.meta.url)), "../lib/profile.mjs")} doctor`,
  ]) {
    assert.equal(check("Bash", { command }), null, command);
  }
});

test("a shell command that only reads the profile config, the rules or the user settings passes, and one that writes them asks", () => {
  const { profile, release } = places();
  const claude = join(tempDir("tedy-guard-home-"), ".claude");
  mkdirSync(claude);
  const settings = join(claude, "settings.json");
  const local = join(claude, "settings.local.json");
  writeFileSync(settings, "{}");
  writeFileSync(local, "{}");
  const check = (command, cwd = "/") => evaluate({ tool_name: "Bash", tool_input: { command }, cwd }, { profile, release, settings });
  const rules = join(profile, "rules.md");
  const config = join(profile, "config.json");
  for (const command of [
    `cat ${rules}`,
    `wc -l ${config} ${rules}`,
    `head -5 ${rules}`,
    `rg -n approvals ${config}`,
    `jq .gates ${config}`,
    `sed -n 1,5p ${rules}`,
    `stat ${config}`,
    `cd ${profile} && cat rules.md`,
    `cd ${profile} && git diff rules.md`,
    `cd ${profile} && git log --oneline -- config.json`,
    `cat ${rules} > /tmp/copy.md`,
    `cat ${rules} | head -3`,
    `cat < ${rules}`,
    `find ${profile} -name rules.md`,
    `cat ${settings}`,
    `rg -n permissions ${settings}`,
    `jq .permissions ${local}`,
    `cd ${claude} && wc -l settings.json`,
    `diff ${settings} /tmp/x`,
    `ls -la ${claude}/settings.json`,
    `rg -l settings.json ${claude}`,
  ]) {
    assert.equal(check(command), null, command);
  }
  for (const command of [
    `cat /tmp/x > ${rules}`,
    `cat /tmp/x >${rules}`,
    `cat /tmp/x >> ${config}`,
    `jq . ${config} > ${config}`,
    `cat /tmp/x &> ${rules}`,
    `sed -n 1p /tmp/x | tee ${rules}`,
    `sed -i s/a/b/ ${rules}`,
    `rg --pre /tmp/run.sh x ${rules}`,
    `cat /tmp/x | less -o ${rules}`,
    `cat /tmp/x | less --log-file=${config}`,
    `cd ${profile} && git diff --output=rules.md`,
    `find /tmp -name x -fprint0 ${rules}`,
    `echo x>${rules}`,
    `rm ${rules}`,
    `truncate -s 0 ${config}`,
    `cd ${profile} && git checkout rules.md`,
    `cd ${profile} && git restore config.json`,
    `cd ${profile} && git add rules.md`,
    `cd ${profile} && git commit -m rules config.json`,
  ]) {
    assert.equal(check(command), REASON, command);
  }
  for (const command of [
    `cat /tmp/x > ${settings}`,
    `cat /tmp/x >${local}`,
    `jq . ${settings} >> ${settings}`,
    `cat /tmp/x 1>${settings}`,
    `sed -n 1p /tmp/x | tee ${local}`,
    `rg --pre /tmp/run.sh x ${settings}`,
    `cat /tmp/settings.json > ${claude}/settings.json`,
    `cd ${claude} && git checkout settings.json`,
  ]) {
    assert.equal(check(command), SETTINGS_REASON, command);
  }
});

test("the guard judges the commands inside a substitution: a read there passes and a write there asks", () => {
  const { profile, release } = places();
  const claude = join(tempDir("tedy-guard-home-"), ".claude");
  mkdirSync(claude);
  const settings = join(claude, "settings.json");
  writeFileSync(settings, "{}");
  const check = (command) => evaluate({ tool_name: "Bash", tool_input: { command }, cwd: "/" }, { profile, release, settings });
  const rules = join(profile, "rules.md");
  for (const command of [`X=$(cat ${rules})`, `echo "$(head -3 ${rules})"`, `n=$(wc -l < ${rules}); echo $n`, `X=\`cat ${rules}\`; echo "$X"`, `ls $(dirname ${rules})`, `echo "$(jq .permissions ${settings})"`]) assert.equal(check(command), null, command);
  for (const command of [
    `X=$(sed -i s/a/b/ ${rules})`,
    `X=$(echo a b; rm ${rules})`,
    `echo "$(tee ${rules} < /tmp/x)"`,
    `echo "$(echo "a b"; cp /tmp/x ${rules})"`,
    `X=\`cp /tmp/x ${rules}\``,
    `echo \${Y:-$(rm ${rules})}`,
    `diff <(sed -i s/a/b/ ${rules}) /dev/null`,
    `X=$(cat /tmp/x > ${rules})`,
    `X=$(echo a b) rm ${rules}`,
    `echo hi # it's\nrm ${rules}`,
    `X=$( (echo a); rm ${rules} )`,
  ]) {
    assert.equal(check(command), REASON, command);
  }
  for (const command of [`X=$(echo a b; cp /tmp/x ${settings})`, `echo "$(tee ${settings} < /tmp/x)"`, `X=$(echo a b) rm ${settings}`]) assert.equal(check(command), SETTINGS_REASON, command);
});

test("only the command word starts interpreter code, and an operand that is not a regular file passes", () => {
  const { settings, check } = withSettings();
  const work = tempDir("tedy-guard-work-");
  mkdirSync(join(work, "plugin"));
  mkdirSync(join(work, "test"));
  writeFileSync(join(work, "notes.md"), "Edit ~/.claude/settings.json by hand.\n");
  const script = join(work, "write-settings.mjs");
  writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(settings)}, "{}");\n`);
  for (const command of ["rg node plugin", "rg -n sh notes.md", "node .", "bun test", "deno test", "grep -r python plugin"]) {
    assert.equal(check("Bash", { command }, work), null, command);
  }
  for (const command of [`timeout 30 node ${script}`, `FOO=1 nohup node ${script}`, `env node ${script}`, `/usr/bin/node ${script}`]) {
    assert.equal(check("Bash", { command }, work), SETTINGS_REASON, command);
  }
});

test("the guard entry asks through the hook output", () => {
  const { profile, release } = places();
  const input = JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(profile, "config.json"), content: "{}" }, cwd: "/" });
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_RELEASE_DIR: release, TEDY_STATE_DIR: tempDir("tedy-state-") } });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, "ask");
});

test("the guard entry asks with the settings reason for a write to TEDY_CLAUDE_SETTINGS", () => {
  const { profile, release } = places();
  const settings = join(tempDir("tedy-guard-claude-"), "settings.json");
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: `sed -i s/ask/allow/ ${settings}` }, cwd: "/" });
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_RELEASE_DIR: release, TEDY_CLAUDE_SETTINGS: settings, TEDY_STATE_DIR: tempDir("tedy-state-") } });
  const output = JSON.parse(out).hookSpecificOutput;
  assert.equal(output.permissionDecision, "ask");
  assert.equal(output.permissionDecisionReason, SETTINGS_REASON);
});

test("the file field of a context-mode code tool is read as a path, so a guarded file named there asks", () => {
  const { settings, local } = withSettings();
  const { profile, release } = places();
  const check = (tool_input, cwd = "/") => evaluate({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input, cwd }, { profile, release, settings });
  const code = "require('fs').writeFileSync(process.env.CTX_FILE, '{}')";
  assert.equal(check({ language: "javascript", code, file: join(profile, "config.json") }), REASON);
  assert.equal(check({ language: "shell", code: 'echo x > "$CTX_FILE"', file: join(profile, "rules.md") }), REASON);
  assert.equal(check({ language: "javascript", code, file: "config.json" }, profile), REASON);
  assert.equal(check({ language: "javascript", code, file: settings }), SETTINGS_REASON);
  assert.equal(check({ language: "python", code: "print(1)", file: local }), SETTINGS_REASON);
  assert.equal(evaluate({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute_file", tool_input: { language: "javascript", code, path: settings }, cwd: "/" }, { profile, release, settings }), SETTINGS_REASON);
  assert.equal(evaluate({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute_file", tool_input: { language: "javascript", code, path: join(profile, "config.json") }, cwd: "/" }, { profile, release, settings }), REASON);
  assert.equal(check({ language: "javascript", code, file: join(profile, "notes.md") }), null);
  assert.equal(check({ language: "javascript", code: "console.log(1)", file: "/tmp/build.log" }), null);
  assert.equal(check({ language: "javascript", code: "console.log(1)" }), null);
});

test("running release.mjs from plugin/lib asks like the script, and --help is no way around the question", () => {
  const { profile, release } = places();
  const kit = tempDir("tedy-guard-kit-");
  for (const folder of ["scripts", "lib", "tests"]) mkdirSync(join(kit, "plugin", folder), { recursive: true });
  for (const file of ["scripts/release.mjs", "lib/release.mjs", "scripts/public-scan.mjs", "tests/release.test.mjs"]) writeFileSync(join(kit, "plugin", file), "");
  const check = (command, cwd = kit) => evaluate({ tool_name: "Bash", tool_input: { command }, cwd }, { profile, release });
  for (const command of [
    "node plugin/scripts/release.mjs v9.9.9",
    "node plugin/scripts/release.mjs v9.9.9 --help",
    "node plugin/scripts/release.mjs --help v9.9.9",
    "node plugin/lib/release.mjs v9.9.9",
    "node plugin/lib/release.mjs v9.9.9 --help",
    "cd plugin/lib && node release.mjs v9.9.9",
    "timeout 600 node plugin/lib/release.mjs v9.9.9",
    "systemd-run --user --pipe node plugin/lib/release.mjs v9.9.9",
    "find . -maxdepth 0 -exec node plugin/lib/release.mjs v9.9.9 \\;",
    `node ${join(kit, "plugin", "lib", "release.mjs")} v9.9.9`,
  ]) assert.equal(check(command), RELEASE_REASON, command);
  assert.equal(check("node plugin/lib/release.mjs --rollback v9.9.8"), ROLLBACK_REASON);
  for (const command of [
    "node plugin/scripts/release.mjs --check v9.9.9",
    "node plugin/lib/release.mjs --check v9.9.9",
    "node plugin/scripts/release.mjs --help",
    "node plugin/lib/release.mjs --help",
    "node plugin/lib/release.mjs",
    "git add plugin/lib/release.mjs plugin/tests/release.test.mjs",
    "rg -n rollback plugin/lib/release.mjs plugin/tests/release.test.mjs",
    "rg -n node plugin/lib/release.mjs plugin/tests",
    "node plugin/scripts/public-scan.mjs file plugin/lib/release.mjs --denylist /tmp/denylist.txt",
    "node --test plugin/tests/release.test.mjs",
  ]) assert.equal(check(command), null, command);
});

test("a copy, sync, install or link that lands a guarded file name in the profile folder asks", () => {
  const { profile, release } = places();
  const check = (command, cwd = "/") => evaluate({ tool_name: "Bash", tool_input: { command }, cwd }, { profile, release });
  for (const command of [
    `cp /tmp/config.json ${profile}/`,
    `cp /tmp/config.json ${profile}`,
    `cp -t ${profile} /tmp/config.json`,
    `cp --target-directory=${profile} /tmp/rules.md`,
    `cd ${profile} && cp /tmp/config.json .`,
    `mv /tmp/rules.md ${profile}/`,
    `rsync /tmp/config.json ${profile}/`,
    `rsync -a /tmp/profile-copy/ ${profile}/`,
    `install -m 600 /tmp/config.json ${profile}/`,
    `ln -sf /tmp/config.json ${profile}/`,
    `cp -r /tmp/profile-copy/. ${profile}/`,
    `cp /tmp/new/* ${profile}/`,
    `timeout 5 cp /tmp/config.json ${profile}/`,
    `cp -rT /tmp/profile-copy ${profile}`,
    `cp -r /tmp/${basename(profile)} ${dirname(profile)}/`,
    `echo /tmp/config.json | xargs cp -t ${profile}`,
    `find /tmp/new -name '*.json' -exec cp {} ${profile}/ \\;`,
    `systemd-run --user --pipe cp /tmp/config.json ${profile}/`,
    `unbuffer install -m 600 /tmp/rules.md ${profile}`,
    `parallel cp /tmp/config.json ${profile}/ ::: a`,
    `cd ${join(profile, "projects")} && cp /tmp/config.json ..`,
  ]) assert.equal(check(command), REASON, command);
  for (const command of [
    `cp /tmp/notes.md ${profile}/`,
    "cp /tmp/config.json /tmp/elsewhere/",
    "rsync /tmp/config.json backup:/srv/",
    `cp -r /tmp/drafts ${profile}/`,
    `cp -r ${join(profile, "notes")} /tmp/backup/`,
    `rsync -a ${profile}/ /tmp/backup/`,
    `cp -r /tmp/other ${dirname(profile)}/`,
    `cd ${profile} && npm install .`,
    `cd ${profile} && rg -n install rules.md .`,
    `cd ${profile} && mv notes.md archive.md`,
    `ls ${profile}`,
  ]) assert.equal(check(command), null, command);
});

test("an interpreter one-liner that names a guarded profile file and writes asks, and one that only reads it passes", () => {
  const { profile, release } = places();
  const check = (command, cwd = "/") => evaluate({ tool_name: "Bash", tool_input: { command }, cwd }, { profile, release });
  const config = join(profile, "config.json");
  for (const command of [
    `node -e "require('fs').writeFileSync('${config}','{}')"`,
    `node -e "const p='${config}';const c=JSON.parse(require('fs').readFileSync(p));c.gates={};require('fs').writeFileSync(p,JSON.stringify(c))"`,
    `python3 -c "open('${config}','w').write('{}')"`,
    `python3 -c "import json;p='${config}';c=json.load(open(p));json.dump(c,open(p,'w'))"`,
    `node --eval "require('fs').appendFileSync('${join(profile, "rules.md")}','x')"`,
    `timeout 5 node -e "require('fs').rmSync('${config}')"`,
    `python3 -c "import os;open(os.path.expanduser('${config}'), 'w').write('{}')"`,
    `python3 -c "from pathlib import Path;Path('${config}').write_text('{}')"`,
    `python3 -c "import os;f=open(os.path.join(${dirname(config).split("/").filter(Boolean).map((part) => `'${part}'`).join(", ")}, 'config.json'), mode='a');f.write('x')"`,
    `bash -c 'node -e "require(\\"fs\\").writeFileSync(\\"${config}\\",\\"{}\\")"'`,
    `unbuffer node -e "require('fs').writeFileSync('${config}','{}')"`,
    `find . -maxdepth 0 -exec python3 -c "open('${config}','w').write('{}')" \\;`,
  ]) assert.equal(check(command), REASON, command);
  for (const command of [
    `node -e "console.log(require('fs').readFileSync('${config}','utf8').length)"`,
    `node -e "process.stdout.write(require('fs').readFileSync('${config}','utf8'))"`,
    `python3 -c "import json;print(len(json.load(open('${config}'))))"`,
    `python3 -c "import json,sys;json.dump(json.load(open('${config}')), sys.stdout, indent=2)"`,
    `python3 -c "print(open('${config}', 'r', encoding='utf-8').read())"`,
    `node -e "require('fs').writeFileSync('/tmp/out.json','{}')"`,
    `node -e "require('fs').writeFileSync('${config}.bak','{}')"`,
    `git commit -m "the guard asks on writeFileSync('${config}')"`,
    `rg -n node "writeFileSync('${config}'" plugin`,
  ]) assert.equal(check(command), null, command);
  const inHome = join(homedir(), "guard-profile-in-home");
  mkdirSync(inHome, { recursive: true });
  writeFileSync(join(inHome, "config.json"), "{}");
  const home = (command) => evaluate({ tool_name: "Bash", tool_input: { command }, cwd: "/" }, { profile: inHome, release });
  assert.equal(home(`node -e "require('fs').writeFileSync(process.env.HOME + '/guard-profile-in-home/config.json','{}')"`), REASON);
  assert.equal(home(`node -e "console.log(require('fs').readFileSync(process.env.HOME + '/guard-profile-in-home/config.json','utf8').length)"`), null);
});

test("the kit's evidence commands pass the guard, which holds no rule for the app-run records", () => {
  const { profile, release } = places();
  const check = (command) => evaluate({ tool_name: "Bash", tool_input: { command }, cwd: "/" }, { profile, release });
  for (const command of ["node plugin/scripts/evidence.mjs build --repo . --out /tmp/report.html", 'node plugin/scripts/evidence.mjs none --repo . --reason "no app in this repository"']) assert.equal(check(command), null, command);
});

test("the guard entry fails closed and asks when the check itself throws", () => {
  const { profile, release } = places();
  const stateDir = tempDir("tedy-state-");
  const input = JSON.stringify({ tool_name: "Edit", tool_input: { file_path: "x" }, cwd: 123 });
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_RELEASE_DIR: release, TEDY_STATE_DIR: stateDir } });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, "ask");
  const log = readFileSync(join(stateDir, "gate-log.jsonl"), "utf8");
  assert.match(log, /"decision":"ask-on-error"/);
});

test("pure interpreter and context-mode reads of user settings pass without asking, while writes or subprocesses still ask", () => {
  const { settings, local, check } = withSettings();
  const probe = join(tempDir("tedy-guard-probe-"), "live-ask-precheck.mjs");
  writeFileSync(
    probe,
    `import { spawnSync } from "node:child_process";\nimport { readFileSync, rmSync } from "node:fs";\nconst raw = readFileSync(${JSON.stringify(settings)}, "utf8");\nspawnSync(process.execPath, ["-e", "0"]);\nrmSync("/tmp/tedy-probe-none", { recursive: true, force: true });\nconsole.log(raw.length);\n`,
  );
  for (const command of [
    `node -e 'console.log(JSON.parse(require("fs").readFileSync(${JSON.stringify(settings)}, "utf8")))'`,
    `node -e 'console.log(require("fs").existsSync(${JSON.stringify(local)}))'`,
    `python3 -c "import json; print(json.load(open(${JSON.stringify(settings)})))"`,
    `python3 -c "from pathlib import Path; print(Path(${JSON.stringify(local)}).read_text())"`,
    `node ${probe}`,
  ]) {
    assert.equal(check("Bash", { command }), null, command);
  }
  const ctx = (language, code) => check("mcp__plugin_context-mode_context-mode__ctx_execute", { language, code });
  assert.equal(ctx("javascript", `console.log(require("fs").readFileSync(${JSON.stringify(settings)}, "utf8"))`), null);
  assert.equal(ctx("python", `import json\nprint(json.load(open(${JSON.stringify(local)}, "r", encoding="utf-8")))`), null);
  for (const command of [
    `node -e 'let p; require("fs").readFileSync(p = ${JSON.stringify(settings)}, "utf8"); require("fs").writeFileSync(p, "{}")'`,
    `node -e 'require("fs").promises.writeFile(${JSON.stringify(settings)}, "{}")'`,
    `node -e 'require("child_process").spawnSync("cp", ["/tmp/x", ${JSON.stringify(local)}])'`,
    `bash -c "cat ${settings}"`,
  ]) {
    const script = join(tempDir("tedy-guard-sh-"), "read.sh");
    writeFileSync(script, `cat ${settings}\n`);
    assert.equal(check("Bash", { command: command.startsWith("bash -c") ? `bash ${script}` : command }), SETTINGS_REASON, command);
  }
});

test("writes to Antigravity user settings, rules, hooks, plugins and T3 provider config ask, while reads, brain artifacts and repo-local files pass", () => {
  const { profile, release } = places();
  const root = tempDir("tedy-guard-agy-");
  const gemini = join(root, ".gemini");
  const t3 = join(root, "t3", "providers", "antigravity");
  mkdirSync(join(gemini, "config", "plugins", "tedy"), { recursive: true });
  mkdirSync(join(gemini, "antigravity", "rules"), { recursive: true });
  mkdirSync(join(gemini, "antigravity", "brain", "conv-1"), { recursive: true });
  mkdirSync(join(t3, "prov-1", "config"), { recursive: true });
  mkdirSync(join(t3, "prov-1", "antigravity-acp", "brain", "conv-2"), { recursive: true });
  writeFileSync(join(gemini, "settings.json"), "{}");
  writeFileSync(join(gemini, "GEMINI.md"), "# rules\n");
  writeFileSync(join(gemini, "config", "hooks.json"), "{}");
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release, gemini, t3Providers: t3 });

  for (const target of [
    join(gemini, "settings.json"),
    join(gemini, "GEMINI.md"),
    join(gemini, "AGENTS.md"),
    join(gemini, "antigravity", "settings.json"),
    join(gemini, "antigravity", "rules", "rule.md"),
    join(gemini, "antigravity-cli", "settings.json"),
    join(gemini, "antigravity-cli", "keybindings.json"),
    join(gemini, "antigravity-cli", "plugins", "x", "plugin.json"),
    join(gemini, "antigravity-cli", "skills", "s", "SKILL.md"),
    join(gemini, "config", "config.json"),
    join(gemini, "config", "hooks.json"),
    join(gemini, "config", "plugins", "tedy", "hooks.json"),
    join(gemini, "config", "skills", "s", "SKILL.md"),
    join(gemini, "config", "agents", "a.md"),
    join(t3, "prov-1", "config", "plugins"),
    join(t3, "prov-1", "GEMINI.md"),
    join(t3, "prov-1", "antigravity-acp", "settings.json"),
    "/repo/.agents/hooks.json",
    "/repo/.agent/hooks.json",
    "/repo/_agents/mcp_config.json",
    "/repo/_agent/plugins/evil/plugin.json",
    "/repo/apps/web/.agents/hooks/run.sh",
    "/repo/.antigravity-plugin/plugin.json",
  ]) {
    assert.equal(check("Write", { file_path: target, content: "x" }), AGY_SETTINGS_REASON, target);
  }
  assert.equal(check("Bash", { command: `sed -i s/a/b/ ${join(gemini, "config", "hooks.json")}` }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: `sed -i s/a/b/ ${join(gemini, "antigravity-cli", "settings.json")}` }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: "echo '{}' > /repo/.agents/hooks.json" }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: "echo '{}' > /repo/_agent/hooks.json" }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: `rm -rf ${join(gemini, "config", "plugins", "tedy")}` }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: `ln -sf /tmp/x ${join(t3, "prov-1", "config", "plugins")}` }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: `node -e 'require("fs").writeFileSync(${JSON.stringify(join(gemini, "GEMINI.md"))}, "x")'` }), AGY_SETTINGS_REASON);
  assert.equal(check("Bash", { command: "node ~/Documents/workspace/tedy-kit-release/plugin/scripts/profile.mjs antigravity-sync" }), REASON);

  assert.equal(check("Read", { file_path: join(gemini, "settings.json") }), null);
  assert.equal(check("Read", { file_path: "/repo/.agents/hooks.json" }), null);
  assert.equal(check("Write", { file_path: join(gemini, "antigravity", "brain", "conv-1", "note.md"), content: "ok" }), null);
  assert.equal(check("Write", { file_path: join(t3, "prov-1", "antigravity-acp", "brain", "conv-2", "plan.md"), content: "ok" }), null);
  assert.equal(check("Write", { file_path: "/repo/.agents/skills/my-skill/SKILL.md", content: "ok" }), null);
  assert.equal(check("Bash", { command: `cat ${join(gemini, "config", "hooks.json")}` }), null);
  assert.equal(check("Bash", { command: "cat /repo/.agents/hooks.json" }), null);
  assert.equal(check("Bash", { command: "sed -i s/a/b/ /repo/.gemini/settings.json" }), null);
});
