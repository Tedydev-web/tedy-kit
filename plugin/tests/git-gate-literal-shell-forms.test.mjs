import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../gates/git-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const base = tempDir("tedy-literal-forms-");
const allowed = (command) => evaluate(command, base).allow === true;
const heredoc = (head, body, tail = "") => `${head} <<'EOF'${tail}\n${body}\nEOF`;
const PUSH = "git push origin main";
const PY_PUSH = 'import subprocess\nsubprocess.run(["git", "push", "origin", "main"])';

const READABLE = {
  "python heredoc": heredoc("python3 -", "import json\nprint(json.dumps({'a': 1}))"),
  "python heredoc without the dash": heredoc("python3", "print(1)"),
  "python heredoc with flags, an argument and a pipe": heredoc('cd /tmp && python3 -I - "$D"', "import sys\nprint(sys.argv[1])", " | head -5"),
  "python heredoc behind timeout": heredoc("timeout 60 python3 -", "print('it''s')"),
  "node heredoc": heredoc("node --input-type=module -", "console.log(`a ${1 + 1}`);"),
  "commands after the heredoc": `${heredoc("python3 -", "print(1)")}\necho done; ls | head -3`,
  "function with arguments": 'rpc(){ curl -s --data "$2" "$1"; echo; }; rpc http://localhost:1 x',
  "function with a space before the brace": "S() { git show origin/main:apps/$1; }; S a.ts",
  "function over several lines": "nav() {\n  agent-browser eval \"$1\" | tail -1\n}\nnav /\nnav /card",
  "case with glob patterns": 'case "$t" in *traffic*|*Home*) break;; "x y") echo no;; *) echo b;; esac',
  "case in a loop with a pattern per line": 'for i in 1 2; do\n  case "$i" in\n    *1*)\n      echo one ;;\n    *) echo other ;;\n  esac\ndone',
  "function whose arguments reach a read": 'q() { gh search prs "$1" --json title; }; q "hook deny"; q "case"',
  "function that passes its arguments on": 'ref() { grep -E "$1" x.txt | head -1; }; clk() { r=$(ref "$1"); echo "$r"; }; clk "a (b|c)"; clk "d"',
  "tracker reads in a loop beside a file that mentions the flag": "for i in 1 2; do node /x/openproject.mjs set $i --start none; done; cat > /tmp/x.py <<'E'\nitems = ['--apply']\nE",
  "batch summary with its script and file in variables": "P=/x/publish-batch.mjs; F=/x/a.json; node $P $F --summary | head -1",
  "python heredoc with an option that takes a value": heredoc("python3 -W ignore", "print(1)"),
  "trap that names git or node as text or on a harmless command": "trap 'echo node done; git worktree remove x' EXIT; ls",
  "unrelated script in a variable beside a kit script name": "rg -l github-write plugin; for f in a b; do node $T $f; done",
  "tracker read beside a printed flag": "for i in 1 2; do node /x/openproject.mjs set $i --start none; done; echo --apply",
  "shell string with escaped quotes": "bash -c \"cd \\\"$d\\\" && git status && echo \\\"git push\\\"\"",
  "trap that calls a cleanup function": "cleanup() { rm -rf x; }; trap cleanup EXIT INT TERM 2>/dev/null",
  "trap that is reset or listed": "trap - EXIT; trap; trap -p INT; trap '' HUP",
  "word trap as search text": "rg -n trap plugin/*.mjs; git log --oneline --grep trap",
  "trap that cleans up": "T=$(mktemp -d); trap 'rm -rf \"$T\"' EXIT; ls",
  "command -v over a loop variable": 'for b in pass gpg; do command -v $b || echo none; done',
};

const HELD = {
  "push inside a python heredoc": heredoc("python3 -", PY_PUSH),
  "push inside a heredoc without the dash": heredoc("python3", PY_PUSH),
  "gh inside a node heredoc": heredoc("node -", 'require("child_process").execSync("gh pr merge 1")'),
  "kit publish script inside a heredoc": heredoc("python3 -", 'import subprocess\nsubprocess.run(["node", "/x/github-write.mjs", "post", "d.md"])'),
  "decoded code inside a heredoc": heredoc("python3 -", 'import base64\nexec(base64.b64decode("cHJpbnQoMSk="))'),
  "push after the heredoc": `${heredoc("python3 -", "print(1)")}\n${PUSH}`,
  "push on the heredoc line": heredoc("python3 -", "print(1)", ` && ${PUSH}`),
  "unquoted heredoc": "python3 - <<EOF\nprint($X)\nEOF",
  "code on stdin beside a heredoc on another descriptor": "echo code | python3 - 3<<'EOF'\nprint(1)\nEOF",
  "code from a later stdin redirect": "python3 - <<'EOF' < /tmp/code.py\nprint(1)\nEOF",
  "two heredocs": "python3 - <<'A' <<'B'\nprint(1)\nA\nimport os\nB",
  "heredoc words passed on by xargs": "xargs python3 <<'EOF'\n-c x\nEOF",
  "shell heredoc": heredoc("bash", "echo hi"),
  "interpreter fed by a pipe": "cat x.py | python3 -",
  "push in a function body": `f() { ${PUSH}; }; f`,
  "push in a function body after another command": `f(){ echo a; ${PUSH}; }; f`,
  "push in a function with spaced parentheses": `f ( ) { ${PUSH}; }; f`,
  "push in a function in parentheses": `f() ( ${PUSH} ); f`,
  "push in a function over several lines": `f() {\n  ${PUSH}\n}\nf`,
  "function that runs its arguments": `f() { "$@"; }; f ${PUSH}`,
  "function that runs its arguments through command": `f() { command "$@"; }; f ${PUSH}`,
  "git subcommand from a function argument": "f() { git $1 origin main; }; f push",
  "gh words from function arguments": 'f() { gh "$@"; }; f pr merge 1',
  "merge number from a function argument": "f() { gh pr merge $1 --squash; }; f 1",
  "gh write flags from function arguments": 'f() { gh api "$1" "$2" repos/o/r/issues; }; f -X POST',
  "gh write flags handed through three functions": 'a() { b "$@"; }; b() { c "$@"; }; c() { gh api repos/o/r/issues "$@"; }; a -X POST',
  "gh write flags in swapped order through a nested function": 'f() { g() { gh api "$1" "$2" repos/o/r/issues; }; g "$2" "$1"; }; f POST -X',
  "gh write flags after a shift": 'f() { local p=$1; shift; gh api "$p" "$@"; }; f repos/o/r/pulls/5/merge -X PUT',
  "gh write flags from a slice of the arguments": "f() { gh api repos/o/r/issues ${@:2}; }; f a -X POST",
  "gh write flags split out of one argument": 'f() { gh api $1; }; f "repos/o/r/issues -X POST"',
  "gh write flags from default values": 'f() { gh api repos/o/r/issues "${1:--X}" "${2:-POST}"; }; f',
  "gh write inside a substitution in a function": 'f() { r=$(gh api "$1" "$2" repos/o/r/issues); }; f -X POST',
  "publish script and verb from swapped arguments": 'f() { node "$2" "$1" d.md; }; f post /x/github-write.mjs',
  "publish script named by a quoted split word": "f() { node \"$@\"; }; f /x/github-wr''ite.mjs post d.md",
  "publish script and verb both in variables": "S=/x/github-write.mjs; V=post; node $S $V d.md",
  "inline code from a function argument": `f() { python3 -c "$1"; }; f 'import os; os.system("git push origin main")'`,
  "inline code with a variable in it from a function argument": `f() { python3 -c "$1"; }; f 'import os; os.system("git push origin $X")'`,
  "push in a heredoc behind an option that takes a value": heredoc("python3 -W ignore", PY_PUSH),
  "push in a node heredoc behind an option that takes a value": heredoc("node -r fs", 'require("child_process").execSync("git push origin main")'),
  "push in a heredoc that never closes": `python3 - <<'EOF'\n${PY_PUSH}`,
  "push in a one-line heredoc that never closes": `node - <<'EOF'\nrequire("child_process").execSync("git push origin main")`,
  "gh write flags from a slice of every argument": "f() { gh api repos/o/r/issues ${*:2}; }; f x -X POST",
  "gh write flags from a bounded slice": "f() { gh api repos/o/r/issues ${@:2:2}; }; f x -X POST",
  "gh write flags from a trimmed argument": 'f() { gh api repos/o/r/issues "${1#x}" "$2"; }; f x-X POST',
  "apply flag from an argument with an empty default": "f() { node /x/openproject.mjs comment 1 --body-file x.md ${1-}; }; f --apply",
  "apply flag in an array": 'A=(--apply --lock 3); node /x/openproject.mjs comment 1 --body-file x.md "${A[@]}"',
  "gh write flags handed to a function in a trap handler": `f() { gh api repos/o/r/issues "$1" "$2"; }; trap 'f -X POST' EXIT`,
  "push in a trap handler with inner quoting 1": "trap \"\\\"git\\\" push origin main\" EXIT",
  "push in a trap handler with inner quoting 2": "trap \"g\\\\it push origin main\" EXIT",
  "push in a trap handler with inner quoting 3": "trap \"git pu\"'s'\"h origin main\" EXIT",
  "push in a shell string with inner quoting 1": "bash -c \"\\\"git\\\" push origin main\"",
  "push in a shell string with inner quoting 2": "bash -c \"g\\\\it push origin main\"",
  "push in a shell string with inner quoting 3": "bash -c \"git pu\"'s'\"h origin main\"",
  "push in a shell string with inner quoting 4": "sh -c 'git pu'\\''sh'\\'' origin main'",
  "gh write flags through a function in a trap spelled another way 1": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap f\\ -X\\ POST EXIT",
  "gh write flags through a function in a trap spelled another way 2": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'f'\" -X POST\" EXIT",
  "gh write flags through a function in a trap spelled another way 3": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'f -X POST' EXIT 2>/dev/null",
  "gh write flags through a function in a trap spelled another way 4": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'f -X POST' EXIT RTMIN+1",
  "gh write flags through a function in a trap spelled another way 5": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'f -X POST' SIG\"\"INT EXIT",
  "gh write flags through a function in a trap spelled another way 6": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'f -X POST' $S EXIT",
  "gh write flags through a function in a trap spelled another way 7": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; command trap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 8": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; A=1 trap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 9": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; time trap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 10": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; >/dev/null trap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 11": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; tr\"\"ap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 12": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; noglob trap 'f -X POST' EXIT",
  "gh write flags through a function in a trap spelled another way 13": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; g() { trap 'f -X POST' EXIT 2>/dev/null; }; g",
  "gh write flags through a function in a trap spelled another way 14": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; g() { trap \"$1\" EXIT; }; g 'f -X POST'",
  "gh write flags through a function in a trap spelled another way 15": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap \"trap 'f -X POST' EXIT 2>/dev/null\" INT",
  "gh write flags through a function in a trap spelled another way 16": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; x=$(trap 'f -X POST' EXIT 2>/dev/null)",
  "gh write flags through a function in a trap spelled another way 17": "f() { gh api repos/o/r/issues \"$1\" \"$2\"; }; trap 'x=$(f -X POST)' EXIT 2>/dev/null",
  "push behind noglob": `noglob ${PUSH}`,
  "push behind nocorrect": `nocorrect ${PUSH}`,
  "push behind coproc": `coproc ${PUSH}`,
  "push in a trap handler inside a function": `f() { trap '${PUSH}' EXIT; }; f`,
  "push in a trap handler after then": `if true; then trap "${PUSH}" EXIT INT; fi`,
  "push in a trap handler": `trap '${PUSH}' EXIT`,
  "push in a trap handler from a function argument": `f() { trap "$1" EXIT; }; f '${PUSH}'`,
  "function name with a dot": `foo.bar() { ${PUSH}; }; foo.bar`,
  "function that calls itself with a longer argument": 'f() { f "$1 x"; }; f a',
  "function that doubles its arguments": 'f() { f "$@" "$@"; }; f a b',
  "function that evals": 'f() { eval "$1"; }; f x',
  "stdin code handed to a function": "f() { python3; }; echo code | f",
  "directory change inside a function body": `f() { :; cd /tmp; }; ${PUSH}`,
  "directory change opening a function body": "f() { cd /tmp; }; git commit -m x",
  "push in a case branch": `case x in *) ${PUSH};; esac`,
  "push in a later case branch": `case x in a) :;; *b*) ${PUSH};; esac`,
  "push after a closed case": `case x in esac\n${PUSH} | cat\n`,
  "push substituted inside a case pattern": `case x in $(${PUSH})*) :;; esac`,
  "runtime command in a case branch": "case x in *) $CMD;; esac",
  "command word from a variable": "A='git push'; $A origin main",
  "write verb in a variable": "V=post; node /x/github-write.mjs $V draft.md --repo o/r",
  "write verb in a quoted variable": 'node /x/github-write.mjs "$V" draft.md --repo o/r',
  "write verb from a function argument": "f() { node /x/github-write.mjs $1 draft.md --repo o/r; }; f post",
  "tracker verb in a variable": "node /x/openproject.mjs $V 1 --apply",
  "apply flag in a variable": "A=--apply; node /x/openproject.mjs comment 1 --body-file x.md $A",
  "apply flag from function arguments": 'f() { node /x/openproject.mjs comment 1 --body-file x.md "$@"; }; f --apply',
};

for (const [name, command] of Object.entries(READABLE)) test(`the git gate reads and allows: ${name}`, () => assert.deepEqual(evaluate(command, base).reason ?? "", ""));

for (const [name, command] of Object.entries(HELD)) test(`the git gate holds: ${name}`, () => assert.equal(allowed(command), false));

test("judging function calls stays bounded on recursion, doubling and many calls", () => {
  const calls = Array.from({ length: 401 }, (_, index) => `f a${index}`).join("; ");
  for (const command of ['f() { f "$1$1$1$1"; }; f abcd', 'f() { f "$@" "$@"; }; f a b', 'f() { f "$1 x"; }; f a', `f() { echo "$1"; }; ${calls}`]) {
    const started = performance.now();
    assert.match(evaluate(command, base).reason, /function calls too deeply/, command.slice(0, 60));
    assert.ok(performance.now() - started < 5_000, command.slice(0, 60));
  }
});

test("a kit publish script keeps taking its file or a read verb through a variable", () => {
  assert.equal(allowed("node /x/doc-comment-file.mjs $F"), true);
  assert.equal(allowed("node /x/openproject.mjs get $ID --relations"), true);
  assert.equal(allowed("node /x/openproject.mjs comment $ID --body-file x.md"), true);
});
