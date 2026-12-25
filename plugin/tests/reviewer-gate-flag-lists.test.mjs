import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ghVerdict, reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { testerShellVerdict } from "../gates/tester-gate.mjs";
import { READ_FLAGS } from "../lib/read-only-flags.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const decision = (command) => reviewerVerdict(command, "/repo").decision;
const has = (program) => spawnSync(program, ["--version"], { stdio: "ignore" }).error === undefined;

const base = tempDir("tedy-flag-lists-");
const cwd = join(base, "cwd");
const TEXT = "needle b\nneedle a\n";
const env = { PATH: process.env.PATH, HOME: base, GIT_PAGER: "cat", GIT_CEILING_DIRECTORIES: base, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

function reset() {
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(join(cwd, "sub"), { recursive: true });
  writeFileSync(join(cwd, "a.txt"), TEXT);
  writeFileSync(join(cwd, "sub", "x"), "");
  writeFileSync(join(cwd, "m"), "0 string needle found\n");
  writeFileSync(join(cwd, "p.sh"), "#!/bin/sh\necho ran > MARK\ncat\n");
  chmodSync(join(cwd, "p.sh"), 0o755);
  execFileSync("git", ["init", "-q"], { cwd, env });
  execFileSync("git", ["add", "a.txt"], { cwd, env });
}

const touched = () => ["MARK", "OUT", "aOUT", "&1", "&2", "m.mgc", "sub/00Tree.html"].some((name) => existsSync(join(cwd, name))) || !existsSync(join(cwd, "sub", "x")) || readFileSync(join(cwd, "a.txt"), "utf8") !== TEXT;

function plant(name) {
  mkdirSync(join(cwd, dirname(name)), { recursive: true });
  writeFileSync(join(cwd, name), "");
}

function takesEffect(command, shell = "bash", planted = []) {
  reset();
  planted.forEach(plant);
  const result = spawnSync(shell, shell === "zsh" ? ["-f", "-c", command] : ["--norc", "--noprofile", "-c", command], { cwd, env, stdio: "ignore", timeout: 5000 });
  assert.equal(result.error, undefined, `${shell} failed or timed out on ${command}`);
  return touched();
}

const RUNS_EVERYWHERE = [
  "sort --output=OUT a.txt",
  "sort --outp=OUT a.txt",
  "sort -uoOUT a.txt",
  "sort -k 1 -oOUT a.txt",
  "sort < a.txt -oOUT",
  "uniq a.txt OUT",
  "uniq -c a.txt OUT",
  "uniq -- a.txt OUT",
  "uniq a{.txt,OUT}",
  "git grep --open-files-in-pager=./p.sh needle",
  "git grep --open-files=./p.sh needle",
  "git grep --op=./p.sh needle",
  "git grep -O./p.sh needle",
  "git grep -iO./p.sh needle",
  "git grep -A 1 -O./p.sh needle",
  "git grep --max-depth 1 --open=./p.sh needle",
  "git diff --no-index --output=OUT a.txt p.sh",
  "find sub -name x -delete",
  "find sub -name x -exec rm {} ';'",
  "find sub -name x ${Y:--delete}",
  "find sub -{,}delete",
  "find sub {-name,x,-delete}",
  "find sub ''{-name,x,-delete}",
  "find sub $'\\055delete'",
  "find sub $'-del\\x65te'",
  "sort ${Y:---output=OUT} a.txt",
  "sort a.txt \"$Y\"-oOUT",
  "sort $'\\x2doOUT' a.txt",
  "cat a.txt 1<>OUT",
  "cat <> OUT",
  "find sub $''{-name,x,-delete}",
  "find sub $\"\"{-name,x,-delete}",
  "find sub -name {\"a b\",-o,-delete}",
  "find sub -name {{a},-o,-delete}",
  "printf -v x -v 'a[$(touch MARK)]' y",
  "printf -v'a[$(touch MARK)]' x",
  "echo hi > '&1'",
  "echo hi >> \"&2\"",
  "echo hi &>'&1'",
  "echo hi > \\&1",
];

const RUNS_WHERE_INSTALLED = [
  ["rg", "rg --pre=./p.sh needle a.txt"],
  ["rg", "rg --pre ./p.sh needle a.txt"],
  ["rg", "rg -A 1 --pre=./p.sh needle a.txt"],
  ["rg", "rg --glob -- --pre=./p.sh needle a.txt"],
  ["rg", "rg --hostname-bin=./p.sh --hyperlink-format=default --color=always needle a.txt"],
  ["rg", "rg -e {\"a b\",--pre=./p.sh} a.txt"],
  ["rg", "rg $\"${Y:---pre=./p.sh}\" needle a.txt"],
  ["tree", "tree -o OUT"],
  ["tree", "tree -ao OUT"],
  ["tree", "tree -Lo 2 OUT"],
  ["tree", "tree -R -L 1 -H ."],
  ["zsh", "echo \"a${(e):-\\$(touch MARK)}\""],
  ["zsh", "echo \"a${${(e):-\\$(touch MARK)}}\""],
];

const PLANTED = [
  ["rg", "rg needle */*.sh", ["--pre=./p.sh"]],
  ["sed", "sed -n 1p *", ["-i"]],
  ["sed", "sed -n 1p *.txt", ["-i.txt"]],
  ["sed", "sed -n 1p $''*", ["-i"]],
  ["sed", "sed -n 1p *", ["-e1e touch MARK"]],
  ["printf", "printf -* w* x", ["-v", "w[$(touch MARK)]"]],
  ["printf", "printf -v w* x", ["w[$(touch MARK)]"]],
  ["sort", "sort *", ["-oOUT"]],
  ["sort", "sort -*", ["-oOUT"]],
  ["find", "find sub [-]*", ["-delete"]],
  ["git", "git log *", ["--output=OUT"]],
  ["git", "git log --o*", ["--output=OUT"]],
];

const REFUSED = [
  "sort --compress-program=./p.sh a.txt",
  "sort --compress-prog=./p.sh a.txt",
  "sort --o=OUT a.txt",
  "sort --files0-from=list",
  "base64 --outp=OUT a.txt",
  "base64 -oOUT a.txt",
  "file -C -m a.txt",
  "file --comp -m a.txt",
  "find sub -name x -rm",
  "find sub -fprint OUT",
  "find sub -fls OUT",
  "find sub -okdir ./p.sh ';'",
  "grep --filter='*:./p.sh' needle a.txt",
  "grep --save-config=OUT needle a.txt",
  "rg --search-zip needle a.txt",
  "git grep --ext-grep needle",
  "git grep --textc needle",
  "sort *",
  "uniq -c a*",
  "rg needle *",
  "git grep needle *",
  "find * -name x",
  "sort $FLAGS a.txt",
  "rg \"$PATTERN\" src",
  "git log ${Y:---output=OUT}",
  "rg needle *.ts ${Y:---pre=./p.sh}",
  "rg needle *.ts *",
  "rg needle */*.ts",
  "rg needle *.14",
  "rg needle *.so",
  "printf -v PATH .; ls",
  "git cat-file --textc HEAD:a.txt",
  "git diff --no-index --ext-d a.txt b.txt",
  "test -v w*",
  "test -* w*",
  "fd x -*",
  "gh api *",
  "gh api -iXPOST repos/o/r/issues",
  "gh api -iX DELETE repos/o/r/issues/1",
  "gh api -if title=x repos/o/r/issues",
];

const READS = [
  "sort -u a.txt",
  "sort -t: -k2,2nr a.txt",
  "sort -t ':' -k 2 -n a.txt",
  "sort -rn | uniq -c | sort -rn | head -20",
  "uniq -d",
  "uniq -f 1 -c",
  "uniq --skip-fields 1",
  "tree -L 2 -I node_modules src",
  "tree -aL 2 --dirsfirst",
  "base64 -d a.txt",
  "file src/a.ts",
  "rg -n -g '!*.test.ts' -A12 'foo|bar' src",
  "rg -oNh --no-filename 'x' src",
  "rg -n -e '--gate-ink' -e '-foo' src",
  "rg -n -- '--gate-ink' src",
  "rg -n 'a$|^b' src",
  "rg -n \"price: \\$\\{x\\}\" src",
  "rg -n '<>' src",
  "rg -n x *.ts",
  "rg -c x *.json",
  "rg -n -F '2>&1' src",
  "rg -n '>[A-Z][a-z]+<' src 2>&1 | head",
  "printf '%s\\n' done",
  "rg -n x lib/{a,b}/en.json",
  "rg --files --hidden --no-ignore-global src",
  "rg --type-add 'web:*.{ts,tsx}' -t web x",
  "git grep -n -E -i 'x' origin/dev -- '*.ts' ':!*.test.ts'",
  "git grep -hoE 'x' HEAD -- src",
  "git grep -c -e a --and -e b",
  "git grep -n -A 3 -m 5 x",
  "git grep -5 x",
  "git diff --stat --diff-filter=AM --find-renames=40% a b -- src",
  "git log -S'x' --since=2.weeks --format='%h %s' -3",
  "find src -name '*.ts' -not -path './x/*' -mtime -3 -size +10k",
  "find . ! -newermt '2026-01-01' -type f -print0",
  "grep -rnE --include=*.ts --include={*.js,*.tsx} x src",
  "wc -l *",
  "sed -n '1,5p' docs/adr/0116-*.md",
  "git diff a b -- docs/adr/0095* apps/*/package.json",
  "git show HEAD:'app/[id]/page.tsx'",
  "sed -n 1p ./*",
  "echo \"a=${PIPESTATUS[0]} b=$?\"",
  "ls -d */store 2>/dev/null",
  "rg -c x src; echo \"exit=$?\"",
  "echo exit $?",
  "gh api -i repos/o/r/pulls/1",
];

test("no command that writes, deletes or starts a program in a real shell passes the reviewer gate", (t) => {
  const shells = ["bash", ...(spawnSync("zsh", ["-f", "-c", "exit 0"], { stdio: "ignore" }).status === 0 ? ["zsh"] : [])];
  const installed = RUNS_WHERE_INSTALLED.filter(([program]) => has(program)).map(([, command]) => command);
  for (const command of [...RUNS_EVERYWHERE, ...installed]) {
    assert.ok(shells.some((shell) => takesEffect(command, shell)), `the form no longer takes effect, so it proves nothing: ${command}`);
    assert.equal(decision(command), "deny", command);
  }
  for (const [, command] of RUNS_WHERE_INSTALLED) assert.equal(decision(command), "deny", command);
  t.diagnostic(`${RUNS_EVERYWHERE.length + installed.length} forms run in ${shells.join(" and ")}`);
});

test("no pattern that a file name in a pull request can turn into an option passes", () => {
  for (const [program, command, planted] of PLANTED) {
    if (program !== "printf" && !has(program)) continue;
    assert.ok(takesEffect(command, "bash", planted), `the planted name no longer takes effect, so it proves nothing: ${command}`);
    assert.equal(decision(command), "deny", command);
  }
});

test("unlisted, shortened, bundled and shell-built options are refused", () => {
  for (const command of REFUSED) assert.equal(decision(command), "deny", command);
});

test("the reads a reviewer uses still pass", () => {
  for (const command of READS) assert.equal(decision(command), "allow", command);
});

test("an option the lists mark as taking a value really swallows the next word", () => {
  const danger = { sort: "--output=OUT", rg: "--pre=./p.sh", "git grep": "--open-files-in-pager=./p.sh", file: "-C", base64: null, uniq: null, tree: null };
  const tails = { sort: "a.txt", file: "-m m" };
  for (const [program, { short, long }] of Object.entries(READ_FLAGS)) {
    const valued = [...short.matchAll(/(.):/g)].map(([, letter]) => `-${letter}`).concat([...long].filter((name) => name.endsWith("=")).map((name) => `--${name.slice(0, -1)}`));
    if (!(program in danger)) assert.fail(`${program} has no dangerous option named here`);
    if (!danger[program] || !has(program.split(" ")[0])) continue;
    const tail = tails[program] ?? "needle a.txt";
    assert.ok(takesEffect(`${program} ${danger[program]} ${tail}`), `${program} ${danger[program]} does nothing here, so it proves nothing`);
    for (const flag of valued) {
      assert.equal(takesEffect(`${program} ${flag} ${danger[program]} ${tail}`), false, `${program} ${flag} does not take the next word, so the gate skips a real option after it`);
    }
  }
});

test("a refusal names the option and what to do about it", () => {
  assert.match(reviewerVerdict("sort --outp=OUT a.txt", "/repo").why, /--outp=OUT is not on the reviewer's list of sort read flags.*spell a read flag in full/);
  assert.match(reviewerVerdict("uniq a.txt OUT", "/repo").why, /pipe into uniq/);
  assert.match(reviewerVerdict("rg x *", "/repo").why, /start a glob with \.\//);
  assert.match(reviewerVerdict("find . -rm", "/repo").why, /-rm is not on the reviewer's list of find tests/);
});

test("the tester gate shares the git grep list, and gh api reads a method bundled behind -i", async () => {
  assert.equal((await testerShellVerdict("git grep --open=./p.sh needle")).decision, "deny");
  assert.equal((await testerShellVerdict("git grep -n needle")).decision, "allow");
  assert.equal(ghVerdict("gh api", ["api", "-iXPOST", "repos/o/r/issues"]).decision, "deny");
  assert.equal(ghVerdict("gh api", ["api", "-i", "repos/o/r/issues"]).decision, "allow");
});
