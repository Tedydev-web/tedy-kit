import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluate } from "../gates/git-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { scanParts, splitParts, splitSegments, substitutions, tokenize, walkCommands, walkSegments } from "../lib/shell-segments.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PUSH = "git push origin main";
const verdictOf = (result) => (result.allow ? "allow" : result.ask ? "ask" : "deny");

function featureRepo() {
  const root = tempDir("tedy-gate-spans-");
  execFileSync("git", ["init", "-q", "-b", "feat", root]);
  execFileSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
  return root;
}

const BEFORE_PUSH = [
  "X=$(echo a b)",
  "X=`echo a b`",
  'X="$(echo "a b")"',
  'X=$(echo "a b" c)',
  "X=$(echo ')' b)",
  "X=$(echo a; echo b)",
  "X=$( (echo a) b )",
  "X=$(echo a b) Y=$(echo c d)",
  "FOO=1 X=$(echo a b)",
  "X=$((1 + 2))",
  "X=<(echo a b)",
  "X=${Y:-a b c}",
  "X=${Y:-a b}",
  "X=$(echo a # '\n)",
  "echo hi # it's\n",
  'echo hi # "quote\n',
  "echo hi # $(\n",
  "echo hi # `\n",
  "echo hi # <<EOF\n",
  "X=$(echo a b) env",
  "X=$(echo a b) command",
  "export X=$(echo a b);",
  "X=$(echo a b)\n",
  ": $(echo a b) &&",
  'X=$(echo "a)" b)',
  "X=$(echo \\) b)",
  "X=$(echo $(echo a b) c)",
  'X="a $(echo b c) d"',
  "X=$'a b'",
  "X=$(cat <<'EOF'\nit's done\nEOF\n)",
  "git commit -m \"$(cat <<'EOF'\nit's done\nEOF\n)\" &&",
  "X=${Y:-$(echo a b)}",
  'X="${Y:-it\'s}"',
];

const AROUND_PUSH = [
  (push) => `X=$( (echo a); ${push} )`,
  (push) => `X=$(echo ")"; ${push})`,
  (push) => `X=$(echo a b; ${push})`,
  (push) => `X="$(echo "a b"; ${push})"`,
  (push) => `X=\`echo a b; ${push}\``,
  (push) => `echo "\${Y:-$(${push})}"`,
  (push) => `echo \${Y:-$(${push})}`,
  (push) => `diff <(${push}) <(echo a b)`,
  (push) => `X=$(echo $(echo a b; ${push}) c)`,
  (push) => `X=$(echo a # ')'\n${push})`,
  (push) => `(#it's\n${push})`,
  (push) => `if true; then (#it's\n${push}; echo 'x); fi`,
  (push) => `echo then (#i)x; ${push}`,
  (push) => `(( 1 # 2 )) || ${push}`,
  (push) => `(( x = #a )); ${push}`,
  (push) => `echo $[ #a ]; ${push}`,
  (push) => `[[ a == #b ]] || ${push}`,
  (push) => `ls (#i)readme*; ${push}`,
  (push) => `echo a # b # c; ${push}`,
  (push) => `echo hi # note; ${push}`,
  (push) => `(( 1 # 2 )) || echo "\nfoo "; ${push}; echo " bar\n'"' #'`,
  (push) => `(( 1 # 2 )) || cat <<EOF\nit's\nEOF\n${push}\necho 'x'`,
  (push) => `echo $'a\\'b'; ${push}; echo $'c\\'d'`,
  (push) => `echo \\\\ #'\n${push}\necho ''`,
  (push) => `echo $[\n #a ]; ${push}`,
  (push) => `cat <<EOF\n$(${push})\nEOF`,
  (push) => `cat <<EOF\n\`${push}\`\nEOF`,
  (push) => `cat <<EOF\nit's $(${push})\nEOF`,
  (push) => `cat <<EOF\n"$(${push})\nEOF`,
  (push) => `cat <<-EOF\n\t$(${push})\n\tEOF`,
  (push) => `X=$(cat <<EOF\nit's $(${push})\nEOF\n)`,
  (push) => `cat <<EOF\n$(cat <<END\n$(${push})\nEND\n)\nEOF`,
  (push) => `cat <<EOF; echo a\n\${X:-$(${push})}\nEOF`,
  (push) => `cat <<1\nit's\n1\n${push} #'`,
  (push) => `cat <<EOF-x\nit's\nEOF-x\n${push} #'`,
  (push) => `cat <<"E"OF\nx\nEOF\n${push}`,
  (push) => `cat <<E$X\nfoo\nE$X\n${push}`,
  (push) => `cat <<EOF\`x\`\nit's\nEOF\`x\`\n${push} #'`,
  (push) => `(( x << y ))\n${push}\ny`,
  (push) => `echo \`echo '\`; ${push}; echo \`'\``,
  (push) => `echo \`echo "\`; ${push}; echo \`"\``,
  (push) => `echo "\${X:-"it's"} $(${push})"`,
  (push) => `echo a\\ #b; ${push}`,
  (push) => `ls *(#qN); ${push}`,
  (push) => `X=$(echo a b; ${push}`,
  (push) => `echo 'never closed; ${push}`,
  (push) => `echo "$(echo a b; ${push}"`,
];

test("the tokenizer keeps a substitution or an expansion as one word", () => {
  assert.deepEqual(tokenize("X=$(echo a b) git push"), ["X=$(echo a b)", "git", "push"]);
  assert.deepEqual(tokenize("X=`echo a b` git push"), ["X=`echo a b`", "git", "push"]);
  assert.deepEqual(tokenize('X="$(echo "a b")" git push'), ['X=$(echo "a b")', "git", "push"]);
  assert.deepEqual(tokenize("X=${Y:-a b c} git push"), ["X=${Y:-a b c}", "git", "push"]);
  assert.deepEqual(tokenize("diff <(sort a b) >(tee c d)"), ["diff", "<(sort a b)", ">(tee c d)"]);
  assert.deepEqual(tokenize("echo $(echo $(echo a b) ')' c) d"), ["echo", "$(echo $(echo a b) ')' c)", "d"]);
  assert.deepEqual(tokenize('echo "a $(echo b c) d" e'), ["echo", "a $(echo b c) d", "e"]);
  assert.deepEqual(tokenize("echo $HOME ${HOME} a>b"), ["echo", "$HOME", "${HOME}", "a", ">b"]);
  assert.deepEqual(tokenize("echo $'a\\'b c\\n' d"), ["echo", "a'b c\\n", "d"]);
});

test("the segment splitter ends a comment at its line, still returns its text, and reads a heredoc inside a substitution", () => {
  assert.deepEqual(splitSegments(`echo hi # it's\n${PUSH}`), ["echo hi", "it's", PUSH]);
  assert.deepEqual(splitSegments(`echo hi # "quote $( \`\n${PUSH}`), ["echo hi", '"quote $', "`", PUSH]);
  assert.deepEqual(splitSegments(`echo hi # <<EOF\n${PUSH}\nEOF`), ["echo hi", "<<EOF", PUSH, "EOF"]);
  assert.deepEqual(splitSegments(`# only a comment; ${PUSH}`), ["only a comment", PUSH]);
  assert.deepEqual(splitSegments("echo a#b; echo $# ${#x}"), ["echo a#b", "echo $# ${#x}"]);
  assert.deepEqual(splitSegments(`echo a\\ #b; ${PUSH}`), ["echo a\\ #b", PUSH]);
  for (const command of [`ls *(#qN); ${PUSH}`, `(( 1 # 2 )) || ${PUSH}`, `(( x = #a )); ${PUSH}`, `echo $[ #a ]; ${PUSH}`, `[[ a == #b ]] || ${PUSH}`, `echo a # b # c; ${PUSH}`]) assert.ok(splitSegments(command).includes(PUSH), command);
  assert.deepEqual(
    splitParts("ls # one\ngit log # two").map((part) => part.comment),
    [undefined, true, undefined, true],
  );
  for (const command of ["(ls # two\n)", "echo $[ #a ]", "echo $[\n #a ]", "(( 1 # 2 ))", "ls *(#qN)", "x=(a # b\n c)", "echo a[1 # b", "echo `echo '`; ls; echo `'`", 'echo `echo "`; ls; echo `"`', "echo `echo $(echo `ls`)`"]) assert.equal(scanParts(command).unclosed, true, command);
  assert.ok(splitSegments(`echo $$'a\\'; ${PUSH}; echo $$'b\\'`).includes(PUSH));
  assert.equal(scanParts("echo `echo 'a b'` `date` \"`pwd`\"").unclosed, false);
  for (const command of ["(cd a && ls) # note", "[ -f x ] && ls # note", "if [ -f x ]; then # it's\nls\nfi", "case a in a) ls # note\n;; esac", "echo a ]] # note", "f() { ls; } # note", "echo \\\\ # it's", "echo $'a\\'b' # it's"]) assert.equal(scanParts(command).unclosed, false, command);
  assert.deepEqual(splitSegments(`echo $'a\\'b'; ${PUSH}; echo $'c\\'d'`), ["echo $'a\\'b'", PUSH, "echo $'c\\'d'"]);
  assert.deepEqual(splitSegments(`echo \\\\ #'\n${PUSH}\necho ''`), ["echo \\\\", "'", PUSH, "echo ''"]);
  assert.equal([...walkCommands("git status # cd /tmp\ngit log", "/w").parts].at(-1).dir, "/w");
  assert.deepEqual(splitSegments(`git commit -m "$(cat <<'EOF'\nit's done\nEOF\n)" && ${PUSH}`), [`git commit -m "$(cat <<'EOF'\nit's done\nEOF\n)"`, PUSH, "cat <<'EOF'"]);
  assert.deepEqual(splitSegments(`X=\${Y:-a; b} ${PUSH}`), [`X=\${Y:-a; b} ${PUSH}`]);
  assert.deepEqual(splitSegments("cat <<EOF\nit's $(date) and `pwd`\nEOF\nls"), ["cat <<EOF", "date", "pwd", "ls"]);
  assert.deepEqual(splitSegments("cat <<'EOF'\n$(date)\nEOF\nls"), ["cat <<'EOF'", "ls"]);
  assert.deepEqual(splitSegments("cat <<EOF\n\\$(date) \\`pwd\\`\nEOF\nls"), ["cat <<EOF", "ls"]);
  assert.equal(walkCommands("cd /a && cat <<EOF\n$(cd /b; git status)\nEOF\ngit log", "/w").parts.at(-1).dir, "/a");
  assert.equal(scanParts("cat <<EOF\n$(cat <<EOF\n".repeat(30)).unclosed, true);
  assert.equal(walkCommands("cat <<E\n$(".repeat(18), "/w").parts.length, 18);
  assert.equal(splitSegments("cat <<E\n$(echo $(cat <<F\n$(date)\nF\n))\nE\nls").filter((text) => text === "date").length, 1);
  assert.equal(walkCommands("cat <<EOF\n$(cd /b; ls) $(git status)\nEOF", "/w").parts.find((part) => part.text === "git status").dir, "/w");
  for (const command of ['cat <<"E"OF\nx\nEOF\nls', "cat <<E$X\nx\nE$X\nls", "cat <<EOF`x`\nx\nEOF\nls", "cat <<EOF$(x)\nx\nEOF\nls", "cat <<E\\OF\nx\nEOF\nls", "(( x << y ))\nls\ny", "(cat <<EOF\nx\nEOF\n)"]) assert.equal(scanParts(command).unclosed, true, command);
  for (const command of ["cat <<1\nit's\n1\nls", "cat <<E.F\nit's\nE.F\nls", "cat <<\\EOF\nit's\nEOF\nls", "cat <<-'EOF'\n\tit's\n\tEOF\nls", "cat <<<x", "echo $((1 << 2))", "cat <<EOF >out\nx\nEOF"]) assert.equal(scanParts(command).unclosed, false, command);
  assert.deepEqual(splitSegments(`cat <<1\nit's\n1\n${PUSH} #'`), ["cat <<1", PUSH, "'"]);
  assert.deepEqual(splitSegments(`cat <<\\EOF\n$(date)\nEOF\n${PUSH}`), ["cat <<\\EOF", PUSH]);
});

test("substitutions returns every command body, however it is quoted or nested", () => {
  assert.deepEqual(substitutions(`X=$( (echo a); ${PUSH} )`), [` (echo a); ${PUSH} `]);
  assert.deepEqual(substitutions(`X=$(echo ")"; ${PUSH})`), [`echo ")"; ${PUSH}`]);
  assert.deepEqual(substitutions(`echo "\${Y:-$(${PUSH})}"`), [PUSH]);
  assert.deepEqual(substitutions("echo $(a $(b) `c`)").toSorted(), ["a $(b) `c`", "b", "c"]);
  assert.deepEqual(substitutions("diff <(a b) >(c d)").toSorted(), ["a b", "c d"]);
  assert.deepEqual(substitutions("echo ${HOME} '$(a)' \"<(b)\" $((1 + 2))").toSorted(), ["(1 + 2)"]);
  assert.equal(substitutions("$(".repeat(30)), null);
});

test("substitutions keeps the answer of its last call and nothing else", () => {
  const nested = "echo $(a $(b))";
  const first = substitutions(nested);
  assert.deepEqual(first, ["a $(b)", "b"]);
  assert.equal(substitutions(nested), first);
  assert.equal(substitutions(["echo $(a ", "$(b))"].join("")), first);
  assert.throws(() => first.push(PUSH), TypeError);
  assert.deepEqual(substitutions(nested, false, false), ["a $(b)"]);
  assert.deepEqual(substitutions(nested), ["a $(b)", "b"]);
  assert.deepEqual(substitutions("diff <(b)"), ["b"]);
  assert.deepEqual(substitutions("diff <(b)", true), []);
  assert.deepEqual(substitutions("diff <(b)"), ["b"]);
  const tooDeep = "$(".repeat(30);
  assert.equal(substitutions(tooDeep), null);
  assert.equal(substitutions(tooDeep), null);
  assert.deepEqual(substitutions(`X=$(${PUSH})`), [PUSH]);
  assert.deepEqual(substitutions(nested), ["a $(b)", "b"]);
  assert.deepEqual(substitutions(`X=$(${PUSH})`), [PUSH]);
});

test("a command word behind a substitution, an expansion or a comment is still judged as a push", () => {
  const repo = featureRepo();
  for (const before of BEFORE_PUSH) {
    assert.notEqual(verdictOf(evaluate(`${before} ${PUSH}`, repo)), "allow", JSON.stringify(before));
    assert.notEqual(verdictOf(evaluate(`${before} git push --force origin feat`, repo)), "allow", `${JSON.stringify(before)} --force`);
  }
  assert.equal(verdictOf(evaluate(`X=$(echo a b) ${PUSH}`, repo)), "ask");
  assert.equal(verdictOf(evaluate(`X=$(echo a b) git push origin feat`, repo)), "allow");
  assert.equal(verdictOf(evaluate("X=$(echo a b) git -C . push origin main", repo)), "ask");
  assert.notEqual(verdictOf(evaluate("X=$(printf '%s' \"a b\") gh pr merge 1", repo)), "allow");
});

test("a push inside a substitution, or after text that never closes, is not allowed unasked", () => {
  const repo = featureRepo();
  for (const around of AROUND_PUSH) assert.notEqual(verdictOf(evaluate(around(PUSH), repo)), "allow", JSON.stringify(around(PUSH)));
  for (const command of ["X=$(echo a b", "echo 'never closed", 'echo "$(echo a b"', "echo `date", "echo ${HOME"]) {
    const result = evaluate(command, repo);
    assert.equal(verdictOf(result), "deny", command);
    assert.match(result.reason, /never closes/, command);
  }
  assert.equal(walkCommands("echo 'never closed", repo).unclosed, true);
  assert.equal(walkCommands("echo 'closed' \"$(echo a)\"", repo).unclosed, false);
});

test("a read that assigns from a substitution passes, and a command word built from one does not", () => {
  const repo = featureRepo();
  for (const command of [
    'R=$(realpath .); ls "$R"',
    'f=$(ls docs/adr/0022-* | head -1); sed -n 1,4p "$f"',
    "for t in a b; do p=$(realpath $t); echo $p; done",
    "n=$(wc -l < README.md); echo $n",
    'B=$(git branch --show-current); git log -1 "$B"',
    "echo hi # it's a note\ngit status",
    "git commit -m \"$(cat <<'EOF'\nit's done\nEOF\n)\"",
    'echo "${HOME:-/tmp}" "$(date +%s)"',
  ]) {
    assert.equal(verdictOf(evaluate(command, repo)), "allow", command);
  }
  for (const command of ["X=$(echo git) && $X push origin main", "$(echo git) push origin main", "git $(echo push) origin main", "git push origin $(echo main)", 'git push origin "$(echo main)"', "git push $(echo --force) origin feat", 'B=$(git branch --show-current); git push origin "$B"']) {
    assert.notEqual(verdictOf(evaluate(command, repo)), "allow", command);
  }
});

test("gates that scan words for a path also see the words inside a substitution", () => {
  const words = (command) => [...walkSegments(command, "/w")].flatMap(({ tokens }) => tokens);
  assert.ok(words("X=$(cat /w/secret a)").includes("/w/secret"));
  assert.ok(words('echo "$(cat /w/secret a)"').includes("/w/secret"));
  assert.ok(words("X=`cat /w/secret a`").includes("/w/secret"));
  assert.ok(words("echo ${Y:-$(cat /w/secret a)}").includes("/w/secret"));
});

test("the reviewer gate refuses a substitution that a comment's quote would have hidden, and a # that follows an open bracket", () => {
  for (const command of ["echo hi # it's\necho $(id) '", "echo hi # it's\necho `id` '", 'echo "${X:-$(id)}"', "echo $[ #a ]; rm x", "echo $[\n #a ]; rm x", "ls (#i)readme*; rm x", "(( 1 # 2 )) || rm x", "echo $'a\\'b'; rm x; echo $'c\\'d'", "echo \\\\ #'\nrm x\necho ''", "echo $$'a\\'; rm x; echo $$'b\\'", "echo $$$'a\\'b'; rm x #'","cat <<EOF\nit's $(rm x)\nEOF", "cat <<EOF\n`rm x`\nEOF", "echo hi # it's\nrm x", "echo 'never closed; rm x"])
    assert.equal(reviewerVerdict(command, "/w").decision, "deny", command);
  for (const command of ["echo hi # it's a note\ngit status", "git status # then look at the log, briefly", "git log -3 # (last three)", "git status # note; rm x"]) assert.equal(reviewerVerdict(command, "/w").decision, "allow", command);
});
