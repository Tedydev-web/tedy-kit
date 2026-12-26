import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, splitSegments, classify, hiddenPublish } from "../gates/git-gate.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

test("splitSegments handles chains, pipes, newlines and shell wrappers", () => {
  assert.deepEqual(splitSegments("cd x && git push; echo ok | cat\ngit status"), ["cd x", "git push", "echo ok", "cat", "git status"]);
  assert.deepEqual(splitSegments("bash -c 'git add . && git push'"), ["git add .", "git push"]);
  assert.deepEqual(splitSegments('echo "a && b"'), ['echo "a && b"']);
});

test("classify recognises git and gh actions through env vars and -C", () => {
  assert.deepEqual(classify("git push origin x", "/w"), { kind: "push", dir: "/w", args: ["origin", "x"] });
  assert.deepEqual(classify("FOO=1 git -C sub commit -am msg", "/w"), { kind: "commit", dir: "/w/sub", all: true });
  assert.deepEqual(classify("git -c core.x=y push", "/w"), { kind: "push", dir: "/w", args: [], risk: "`git -c core.x=y` can change where this push goes" });
  for (const command of ["2>&1 git push origin x", "</dev/null git push origin x", "< /dev/null git push origin x", "2> err git push origin x", "&>/dev/null git push origin x", "FOO=1 >out git push origin x", "(2>&1 git push origin x)", "sudo 2>&1 git push origin x", "env 2>/dev/null git push origin x", "2>&- git push origin x", ">&- git push origin x", "<&- git push origin x", "timeout 30 >/dev/null git push origin x", "nice -n 5 2>&1 git push origin x", "git 2>&1 push origin x", "git -C . 2> err push origin x", "timeout >/dev/null 30 git push origin x", "sudo 2>&1 -u x git push origin x"]) {
    assert.equal(classify(command, "/w").kind, "push", command);
  }
  assert.deepEqual(splitSegments(">| f git push origin main"), [">| f git push origin main"]);
  assert.equal(classify(">| f git push origin main", "/w").kind, "push");
  for (const [command, flag] of [["git push --repo '>' --force origin feat", "--force"], ["git push -o \"2>\" --delete origin x", "--delete"], ["git push --push-option \\> --mirror", "--mirror"]]) {
    assert.ok(classify(command, "/w").args.includes(flag), command);
  }
  assert.deepEqual(classify("git push >'out' origin x", "/w").args, ["origin", "x"]);
  for (const command of [">'-x' git push origin x", ">\\&x git push origin x", "2>'|x' git push origin x", "git >'-x' push origin x", "2>- git push origin x"]) {
    assert.equal(classify(command, "/w").kind, "push", command);
  }
  assert.ok(classify("git push 2>- --force origin feat", "/w").args.includes("--force"));
  for (const command of ["gh api -iX PUT repos/o/r/pulls/1/merge", "gh api -iXPUT repos/o/r/pulls/1/merge"]) {
    assert.deepEqual(classify(command, "/w"), { kind: "github-write", dir: "/w", pr: true, verbs: ["merge"] }, command);
  }
  for (const command of ["gh api --template '>' -X PUT repos/o/r/pulls/1/merge", "gh api -H \"2>\" --method PUT repos/o/r/pulls/1/merge", "gh api -H 'Accept: application/vnd.github+json' -X PUT repos/o/r/pulls/1/merge", "gh api --hostname github.com -q .sha -X PUT repos/o/r/pulls/1/merge"]) {
    assert.deepEqual(classify(command, "/w"), { kind: "github-write", dir: "/w", pr: true, verbs: ["merge"] }, command);
  }
  assert.equal(classify("gh api -t '<' --method DELETE repos/o/r/git/refs/heads/x", "/w").kind, "github-write");
  for (const command of ["2>&1 gh pr merge 12", "</dev/null gh pr merge 12", ">/tmp/o gh pr edit 12 --title x", "<&- gh pr merge 12", "gh 2>&1 pr merge 12", "gh 2> err pr merge 12"]) {
    assert.equal(classify(command, "/w").kind, "github-write", command);
  }
  assert.deepEqual(classify("cd ~/kit", "/w"), { kind: "cd", dir: join(homedir(), "kit") });
  assert.deepEqual(classify("cd", "/w"), { kind: "cd", dir: homedir() });
  assert.equal(classify("gh pr create --fill", "/w").kind, "pr-create");
  assert.equal(classify("gh pr review 12 --comment -b hi", "/w").kind, "github-write");
  assert.equal(classify("gh api -X POST repos/o/r/pulls/1/reviews", "/w").kind, "github-write");
  assert.equal(classify("gh api repos/o/r/pulls/1/comments -f body=x", "/w").kind, "github-write");
  assert.equal(classify("gh api graphql -f query='mutation { minimizeComment }'", "/w").kind, "github-write");
  assert.equal(classify("gh api graphql -f query='query { repository { name } }'", "/w").kind, "read");
  assert.equal(classify("gh api repos/o/r/pulls/1", "/w").kind, "read");
  assert.equal(classify("gh pr view 12 --json body", "/w").kind, "read");
  assert.equal(classify("gh search prs --review-requested=@me", "/w").kind, "read");
  assert.equal(classify("gh run list", "/w").kind, "read");
  assert.equal(classify("gh auth status", "/w").kind, "read");
  for (const command of ["gh pr merge 12", "gh pr edit 12 --title x", "gh pr close 12", "gh pr ready 12", "gh issue create -t x", "gh release create v1", "gh repo delete o/r"]) {
    assert.equal(classify(command, "/w").kind, "github-write", command);
  }
  assert.equal(classify("gh pr checkout 12", "/w").kind, "other");
  assert.equal(classify("gh api graphql -f query=@m.graphql", "/w").kind, "github-write");
  assert.equal(classify("gh api graphql -F query=@-", "/w").kind, "github-write");
  assert.equal(classify("git status --short", "/w").kind, "read");
  assert.deepEqual(classify("git add -A", "/w"), { kind: "add", dir: "/w", args: ["-A"] });
  assert.equal(classify("npm test", "/w").kind, "other");
});

test("gh api write flags count in attached and = forms, and help or version is a read", () => {
  for (const command of ["gh api -XPUT repos/o/r/pulls/12/merge", "gh api -X=PUT repos/o/r/pulls/12/merge", "gh api -XPOST repos/o/r/pulls/12/merge", "gh api repos/o/r/issues/1/comments -fbody=x", "gh api repos/o/r/issues/1/comments -Fbody=@f", "gh api repos/o/r/issues/1/comments --input=b.json", "gh api graphql --input=q.json"]) {
    assert.equal(classify(command, "/w").kind, "github-write", command);
  }
  for (const command of ["gh api -XGET repos/o/r/pulls", "gh pr --help", "gh pr merge --help", "gh pr ready -h", "gh pr create --help", "gh version"]) {
    assert.equal(classify(command, "/w").kind, "read", command);
  }
  assert.equal(evaluate("gh pr merge --subject --help 12", "/w", { gates: { ...ALL_GATES_ON, ghWrites: false } }).ask, true);
});

test("git commit and push are never blocked, chained or not", () => {
  const repo = featureRepo();
  for (const command of ["git add -A && git commit -m x && git push", "npm test && git push -u origin feat", "git commit -m 'why > because'", "gh pr create --draft --fill"]) {
    assert.equal(evaluate(command, repo).allow, true, command);
  }
});

test("direct GitHub writes are denied with the approved path in the reason", () => {
  const result = evaluate("gh api -X POST repos/o/r/pulls/1/reviews --input r.json", "/w");
  assert.equal(result.allow, false);
  assert.match(result.reason, /github-write\.mjs/);
});

test("merging or marking a PR ready asks the user, closing a PR passes, editing or closing an issue stays denied", () => {
  for (const command of ["cd x && gh pr merge 12 --squash", "gh pr ready 12"]) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, command);
    assert.equal(result.ask, true, command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  for (const command of ["gh pr close 12", "gh pr close https://github.com/o/r/pull/12", "gh -R o/r pr close 12"]) assert.equal(evaluate(command, "/w").allow, true, command);
  for (const [command, why] of [["gh pr close 12 --comment done", /comment/], ["gh pr close 12 -c done", /comment/], ["gh pr close 12 --comment=done", /comment/], ["gh pr close 12 -d", /branch/], ["gh pr close 12 --delete-branch", /branch/]]) {
    const result = evaluate(command, "/w");
    assert.equal(result.ask, true, command);
    assert.match(result.reason, why, command);
  }
  for (const command of ["gh pr edit 12 --body x", "gh pr edit 12 --body-file b.md", "gh pr edit 12 -F b.md", "gh pr edit 12 -b x", "gh -R o/r pr edit 12 --body=x", "gh pr edit https://github.com/o/r/pull/12 --body-file=b.md"]) assert.equal(evaluate(command, "/w").allow, true, command);
  for (const command of ["gh pr edit 12 --base dev --title x", "gh pr edit 12 --title x --base dev", "gh pr edit 12 -B dev --add-label bug", "gh pr edit 12 --base", "gh pr edit 12 --base=", "gh pr edit 12 13 --base dev", "gh pr edit 12 --title x", "gh pr edit 12", "gh issue edit 3 --body x", "gh issue close 3"]) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, command);
    assert.notEqual(result.ask, true, command);
    assert.match(result.reason, /belongs to the user/, command);
    assert.doesNotMatch(result.reason, /merging/, command);
  }
});

test("retargeting a PR's base asks, naming the PR and the base, and a body flag beside it keeps its work-package check", () => {
  for (const [command, pr, base] of [
    ["gh pr edit 12 --base dev", "PR #12", "dev"],
    ["gh pr edit 12 -B dev", "PR #12", "dev"],
    ["gh pr edit 12 --base=release/1.2 --body x", "PR #12", "release/1.2"],
    ["gh pr edit 12 --body-file b.md -B staging", "PR #12", "staging"],
    ["gh pr edit 19 --repo acme/web-shop --base dev", "PR acme/web-shop#19", "dev"],
    ["gh pr edit --base dev", "the current branch's PR", "dev"],
  ]) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, command);
    assert.equal(result.ask, true, command);
    assert.equal(result.reason, `tedy gate: retargeting ${pr} to ${base} belongs to the user and requires explicit one-way [AP-<8hex>] confirmation for this PR's base change.`, command);
  }
  assert.equal(evaluate("gh pr edit 12 --base dev", "/w", { gates: { ...ALL_GATES_ON, ghWrites: false } }).allow, true);
});

test("gh pr create must open a draft", () => {
  const result = evaluate("git push -u origin feat && gh pr create --fill", "/w");
  assert.equal(result.allow, false);
  assert.match(result.reason, /--draft/);
  assert.equal(evaluate("gh pr create -d --fill", "/w").allow, true);
});

test("pushes that rewrite history or land on an integration branch ask the user", () => {
  for (const command of ["git push origin dev", "git push -f", "git push --force-with-lease=feat origin feat", "git push origin +feat", "git push origin :feat", "git push origin HEAD:main", "git push -d origin feat", "cd x && git push origin refs/heads/production"]) {
    const result = evaluate(command, "/w");
    assert.equal(result.ask, true, command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  assert.equal(evaluate("git push -u origin feat", "/w").allow, true);
});

test("a bare git push asks only when the branch tracks an integration branch", () => {
  const root = tempDir("tedy-gate-");
  const git = (...args) => execFileSync("git", ["-C", join(root, "work"), ...args], { stdio: "ignore" });
  execFileSync("git", ["init", "-q", "--bare", "-b", "dev", join(root, "remote.git")]);
  execFileSync("git", ["clone", "-q", join(root, "remote.git"), join(root, "work")], { stdio: "ignore" });
  writeFileSync(join(root, "work", "a.txt"), "a\n");
  git("add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  git("push", "-q", "origin", "dev");
  assert.equal(evaluate("git push", join(root, "work")).ask, true);
  git("checkout", "-qb", "feat");
  assert.equal(evaluate("git push", join(root, "work")).allow, true);
});

const verdictOf = (result) => (result.allow ? "allow" : result.ask ? "ask" : "deny");

test("a bundled short push flag that holds -f or -d asks like --force; a cluster of known letters passes, and one with -o asks", () => {
  for (const command of ["git push -fu origin feature", "git push -uf origin main", "git push -uf origin feature", "git push -df origin feat", "git push -4f origin feat", "git push -qfu origin feat"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /can rewrite or delete remote branches/, command);
  }
  for (const command of ["git push -u origin feat", "git push -qu origin feat", "git push -uvn origin feat"]) assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
  for (const command of ["git push -uo ci.skip origin feature", "git push -of origin feat"]) assert.equal(verdictOf(evaluate(command, "/w")), "ask", command);
});

test("a git global option with a separate value word is skipped, never read as the subcommand", () => {
  for (const command of ["git --git-dir /tmp/x/.git push --force origin feature", "git --work-tree . push --force origin feature", "git --namespace x push --force origin feature", "git --attr-source HEAD push -f origin feature", "git --super-prefix x/ push -f origin feature", "git -C /tmp push --force origin feature", "git --work-tree . -C /tmp push origin main"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "ask", command);
  }
  assert.deepEqual(classify("git --work-tree . --namespace x push origin feat", "/w"), { kind: "push", dir: "/w", args: ["origin", "feat"], risk: "`git --work-tree .` can change where this push goes" });
  assert.equal(verdictOf(evaluate("git --work-tree . push origin feat", "/w")), "ask");
  for (const command of ["git --git-dir x config alias.p '!git push -f'", "git --git-dir x -c alias.p=push p origin main", "git --work-tree . --config-env alias.p=E p"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "deny", command);
  }
});

test("a push through --git-dir asks, a bare push or a feature refspec alike, because the gate does not resolve that work tree", () => {
  const root = tempDir("tedy-gate-gitdir-");
  const git = (...args) => execFileSync("git", ["-C", join(root, "main"), ...args], { stdio: "ignore" });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(root, "remote.git")]);
  execFileSync("git", ["clone", "-q", join(root, "remote.git"), join(root, "main")], { stdio: "ignore" });
  writeFileSync(join(root, "main", "a.txt"), "a\n");
  git("add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  git("push", "-q", "-u", "origin", "main");
  execFileSync("git", ["init", "-q", "-b", "feat", join(root, "feat")]);
  const feat = join(root, "feat");
  assert.equal(verdictOf(evaluate(`git -C ${join(root, "main")} push`, feat)), "ask");
  assert.equal(verdictOf(evaluate(`git --git-dir ${join(root, "main", ".git")} push`, feat)), "ask");
  assert.equal(verdictOf(evaluate(`git --git-dir=${join(root, "main", ".git")} push`, feat)), "ask");
  assert.equal(verdictOf(evaluate(`git -C ${join(root, "main")} push origin feat`, feat)), "allow");
  const result = evaluate(`git --git-dir ${join(root, "main", ".git")} push origin feat`, feat);
  assert.equal(verdictOf(result), "ask");
  assert.match(result.reason, /--git-dir/);
});

test("push config set inline with -c on a push asks", () => {
  for (const command of ["git -c remote.origin.push=+HEAD:main push origin", "git -c remote.origin.push=refs/heads/feat push origin", "git -c remote.origin.mirror=true push", "git -c remote.origin.mirror push origin", "git -c push.default=matching push", "git -c Remote.PushDefault=upstream push", "git -c REMOTE.origin.PUSH=+HEAD:main push origin"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  assert.equal(verdictOf(evaluate("git -c user.name=x push origin feat", "/w")), "allow");
});

test("a git config command that redirects later pushes asks", () => {
  for (const command of ["git config remote.origin.push +HEAD:main", "git config --add remote.origin.push +HEAD:main", "git config --global push.default matching", "git config remote.pushDefault upstream", "git config set remote.origin.mirror true", "git -C /tmp config remote.origin.mirror true", "git config --file .git/config remote.up.push refs/heads/main", "git config --unset remote.origin.push"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /later pushes/, command);
  }
  for (const command of ["git config user.name x", "git config --get remote.origin.url", "git config pull.rebase true", "git config --get remote.origin.push", "git config --get-all remote.origin.push", "git config get remote.origin.mirror", "git config -l"]) assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
});

test("git send-pack and git subtree push are judged as pushes", () => {
  for (const command of ["git send-pack --force /tmp/r feature", "git send-pack /tmp/r feature", "git send-pack /tmp/r", "git -C /tmp send-pack --all /tmp/r"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /send-pack/, command);
  }
  for (const command of ["git subtree push --prefix=site origin main", "git subtree -P site push origin main", "git subtree push --prefix site origin main", "git subtree push --prefix=site origin +feat", "git subtree push --prefix=site origin feat:main"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "ask", command);
  }
  assert.equal(verdictOf(evaluate("git subtree push --prefix=site origin feat", "/w")), "allow");
  assert.equal(classify("git subtree -P site push origin feat", "/w").kind, "push");
});

test("a push whose remote, refspec or flag is not literal asks", () => {
  for (const command of ["B=main; git push origin $B", 'git push origin "$BRANCH"', "git push origin ${B}", "git push origin `echo main`", 'git push origin "$(git branch --show-current)"', "F=--force; git push $F origin feat", "git push $R feat", "git subtree push --prefix=site origin $B"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /not literal/, command);
  }
  assert.equal(verdictOf(evaluate("git push -u origin feat", "/w")), "allow");
});

test("a push is allowed unasked only in a shape the gate fully reads: known options and literal remote and refspecs", () => {
  for (const command of ["git push origin 'refs/heads/*:refs/heads/*'", "git push origin ma{in,}", "git push origin HEAD:heads/main", "git push origin heads/main", "git push origin feat:refs/heads/main", "git push --mirr origin", "git push --dele origin feat", "git push --repo=origin main", "git push --repo origin feat", "git push --receive-pack=x origin feat", "git push --exec=x origin feat", "git push -o ci.skip origin feat", "git push --atomic origin feat", "git push -4 origin feat", "git push origin feat:", "git push origin @", "git push origin main~1:feat", "git push origin HEAD^:feat", "git push origin @{u}:feat", "git push -- origin feat"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  for (const command of ["git push origin feat", "git push -u origin feat", "git push --set-upstream origin feat", "git push -q --follow-tags origin feat", "git push --no-verify -n --porcelain --progress -v origin feat", "git push -uq origin feat", "git push --quiet --verbose --dry-run origin feat", "git push origin HEAD:feat", "git push origin refs/heads/feat", "git push origin feat:feat", "git push https://github.com/o/r.git feat"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
  }
});

test("an env or GIT_* prefix on a push, or a GIT_* variable set earlier in the same command, asks", () => {
  for (const command of ["GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.default GIT_CONFIG_VALUE_0=matching git push origin feat", "env GIT_CONFIG_PARAMETERS=\"'remote.origin.mirror=true'\" git push origin feat", "env FOO=1 git push origin feat", "GIT_DIR=/tmp/x/.git git push origin feat", "export GIT_CONFIG_PARAMETERS=\"'remote.origin.mirror=true'\"; git push origin feat", "GIT_DIR=/x && git push origin feat", "nohup env GIT_NAMESPACE=x git push origin feat"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /GIT_|env/, command);
  }
  for (const command of ["FOO=1 git push origin feat", "GIT_PAGER=cat git log -1", "export GIT_PAGER=cat; git log -1"]) assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
});

test("a dashed git binary is judged like git with that subcommand", () => {
  for (const command of ["/usr/lib/git-core/git-push --force origin feat", "git-push origin main", "git-push --mirr origin", "git-config remote.origin.push +HEAD:main", "git-remote add --mirror=push m /tmp/r.git", "git-send-pack /tmp/r feat"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "ask", command);
  }
  assert.equal(verdictOf(evaluate("/usr/lib/git-core/git-push origin feat", "/w")), "allow");
});

test("a git global option other than -C with a literal dir, and a -c whose key may touch the push, ask on a push", () => {
  for (const command of ["git --work-tree . push origin feat", "git --namespace x push origin feat", "git --bare push origin feat", "git --no-pager push origin feat", "git --exec-path=/x push origin feat", "git -c http.extraHeader=x push origin feat", "git -c credential.helper=x push origin feat", "git -C $D push origin feat", "git -C ~/r push origin feat"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  for (const command of ["git -C /tmp/r push origin feat", "git -c user.name=x -c color.ui=never push origin feat", "git -C sub -c advice.pushNonFastForward=false push -u origin feat"]) assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
});

test("git remote that adds a mirror or sets a push URL asks; reading remotes stays open", () => {
  for (const command of ["git remote add --mirror=push m /tmp/r.git", "git remote add --mirror m /tmp/r.git", "git remote add --mirr=push m /tmp/r.git", "git remote set-url --push origin /tmp/r.git", "git remote set-url --pu origin /tmp/r.git", "git -C /tmp remote set-branches --mirror origin x"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /later pushes/, command);
  }
  for (const command of ["git remote -v", "git remote show origin", "git remote add up https://example.com/o/r.git", "git remote set-url origin https://example.com/o/r.git"]) assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
});

test("git config of a push key is a read or a write by position, not by any word in it", () => {
  for (const command of ["git config remote.origin.push list", "git config remote.origin.push get", "git config remote.origin.pushurl /tmp/r.git", "git config branch.feat.pushRemote up", "git config push.autoSetupRemote true", "git config --unset push.default", "git config --add remote.origin.push x", "git config set push.default current", "git config unset push.default", "git config --replace-all remote.origin.push x", "git config -f .git/config remote.o.push x", "git config --global --type bool remote.o.mirror true"]) {
    const result = evaluate(command, "/w");
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /later pushes/, command);
  }
  for (const command of ["git config push.default", "git config --get push.default", "git config get push.default", "git config --get-all remote.origin.push", "git config -l", "git config list", "git config --global push.default", "git config --file x remote.o.push", "git config --get remote.origin.push +HEAD"]) {
    assert.equal(verdictOf(evaluate(command, "/w")), "allow", command);
  }
});

test("a push asks when the gate cannot read the branch or upstream it would land on", () => {
  const outside = tempDir("tedy-gate-no-repo-");
  for (const command of ["git push", "git push origin", "git push -u origin", "git push origin HEAD", "git push origin +HEAD", `git clone /tmp/none.git r && git -C r push`, "git -C missing push origin HEAD"]) {
    const result = evaluate(command, outside);
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  assert.match(evaluate("git push", outside).reason, /cannot read the branch/);
  for (const command of ["git push origin feat", "git push origin HEAD:feat", "git push -u origin feat:feat"]) assert.equal(verdictOf(evaluate(command, outside)), "allow", command);
});

function featureRepo() {
  const root = tempDir("tedy-gate-feature-");
  execFileSync("git", ["init", "-q", "-b", "feat", root]);
  execFileSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
  return root;
}

test("git behind a process wrapper is judged as the same push", () => {
  const repo = featureRepo();
  for (const wrapper of ["ssh-agent", "taskset -c 0", "taskset 0x1", "fakeroot", "strace -f -o /tmp/t", "unshare -r", "watch -n 5", "nice -n 5", "ionice -c 3", "nohup", "timeout 60", "stdbuf -o0", "chrt 10", "chrt -r 10", "setsid", "flock /tmp/l", "time", "command", "exec", "nice timeout 5 taskset 0x1"]) {
    assert.equal(verdictOf(evaluate(`${wrapper} git push origin main`, repo)), "ask", wrapper);
    assert.equal(verdictOf(evaluate(`${wrapper} git push --force origin feat`, repo)), "ask", `${wrapper} --force`);
    assert.equal(verdictOf(evaluate(`${wrapper} git push origin feat`, repo)), "allow", `${wrapper} feature`);
  }
  assert.equal(verdictOf(evaluate("nice git send-pack /tmp/r feat", repo)), "ask");
  for (const command of ["xargs -n1 git push origin", "echo feat | xargs git push origin", "xargs -I{} git push origin {}", "parallel git push origin ::: main", "parallel -j1 git push origin ::: feat"]) {
    const result = evaluate(command, repo);
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /belongs to the user/, command);
  }
  for (const command of ["nice npm test", "timeout 60 npm test", "xargs rg foo", "taskset -c 0 npm test", "strace -f ls"]) assert.equal(verdictOf(evaluate(command, repo)), "allow", command);
});

test("a terminal or user runner whose command text holds a git push asks", () => {
  const repo = featureRepo();
  for (const command of ["su -c 'git push origin feat' root", "tmux new -d 'git push origin feat'", "tmux send-keys -t 0 'git push origin feat' Enter", "tmux send-keys -t 0 git push origin feat Enter", "screen -dm git push origin feat", "ssh host 'cd r && git push origin feat'", "watch 'git push origin feat'", "watch -n 5 'git push origin feat/x'", "parallel 'git push origin feat/x' ::: 1", "runuser -u x -- git send-pack /tmp/r feat", "nohup su -c 'git subtree push --prefix=a origin feat'"]) {
    const result = evaluate(command, repo);
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /runs a git push/, command);
  }
  for (const command of ["sh -c 'git push origin main'", "bash -c 'git push origin main'", "zsh -c 'git push origin main'"]) assert.equal(verdictOf(evaluate(command, repo)), "ask", command);
  for (const command of ["tmux new -d 'npm test'", "su -c 'git status' root", "ssh host uptime", "sh -c 'git push origin feat'"]) assert.equal(verdictOf(evaluate(command, repo)), "allow", command);
});

test("git subcommands that run a command ask when that command holds a git push", () => {
  const repo = featureRepo();
  for (const command of ["git submodule foreach 'git push origin feat'", "git submodule foreach git push origin feat", "git submodule foreach --recursive 'git send-pack /tmp/r feat'", "git rebase -x 'git push origin feat' main", "git rebase --exec 'git push origin feat' main", "git rebase --exec='git push origin feat' main", "git rebase -i -x 'npm test && git push origin feat' main", "git bisect run git push origin feat", "git -C . bisect run sh -c 'git push origin feat'"]) {
    const result = evaluate(command, repo);
    assert.equal(verdictOf(result), "ask", command);
    assert.match(result.reason, /runs a git push/, command);
  }
  for (const command of ["git submodule foreach git status", "git rebase -i", "git rebase main", "git rebase -x 'npm test' main", "git bisect run npm test", "git submodule update --init"]) assert.equal(verdictOf(evaluate(command, repo)), "allow", command);
});

test("a repository listed in gates.pushExempt pushes to main without asking, but still asks before rewriting history", () => {
  const kit = tempDir("tedy-kit-repo-");
  execFileSync("git", ["init", "-q", kit]);
  assert.equal(evaluate("git push origin main", kit).ask, true);
  const gates = { ...ALL_GATES_ON, pushExempt: [kit] };
  assert.equal(evaluate("git push origin main", kit, { gates }).allow, true);
  assert.equal(evaluate(`git -C ${kit} push -q origin main`, "/w", { gates }).allow, true);
  assert.equal(evaluate("git push -f origin main", kit, { gates }).ask, true);
});

test("with draftPrOnly off a ready PR may be opened; the user-owned gh writes stay blocked", () => {
  const gates = { ...ALL_GATES_ON, draftPrOnly: false };
  assert.equal(evaluate("gh pr create --fill", "/w", { gates }).allow, true);
  assert.equal(evaluate("gh pr merge 12", "/w", { gates }).allow, false);
});

test("git and gh are recognised behind command, exec, env and absolute paths", () => {
  for (const command of ["command git push --force origin main", "/usr/bin/git push --force origin main", "env FOO=1 git push --force origin main", "exec git push --force origin main", "env -i HOME=/h /usr/bin/git push -f"]) {
    assert.equal(evaluate(command, "/w").ask, true, command);
  }
  assert.equal(evaluate("command gh pr merge 12", "/w").allow, false);
  assert.equal(classify("/opt/homebrew/bin/git -C sub commit -m x", "/w").kind, "commit");
});

test("heredoc bodies are data, not commands", () => {
  assert.deepEqual(splitSegments("cat <<'EOF' > notes.md\ngit push --force origin main\nEOF\ngit status"), ["cat <<'EOF' > notes.md", "git status"]);
  assert.deepEqual(splitSegments("git commit -F - <<EOF\nmention github-write.mjs post here\nEOF"), ["git commit -F - <<EOF"]);
  assert.equal(evaluate("cat <<-'END'\n\tgit push -f origin main\n\tEND", "/w").allow, true);
});

test("a publishing script hidden from the permission rules asks; a plain node call is left to them", () => {
  assert.match(hiddenPublish("bash -c 'node /k/scripts/github-write.mjs post d.md'"), /github-write\.mjs post/);
  assert.ok(hiddenPublish("env X=1 node /k/scripts/gdoc-comments.mjs reply AAA --body-file b.txt"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/gdoc-comments.mjs edit AAA --body-file b.txt"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/gdoc-comments.mjs delete AAA"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/doc-comment-file.mjs post items.json --html f.html --apply"));
  assert.equal(hiddenPublish("env X=1 node /k/scripts/doc-comment-file.mjs post items.json --html f.html"), null);
  assert.ok(hiddenPublish("bash -c 'node /k/scripts/github-write.mjs unresolve PRRT_1'"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/openproject.mjs comment-edit 991 --body-file b.txt --apply"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/openproject.mjs relation 21448 21450 --type blocks --apply"));
  assert.ok(hiddenPublish("env X=1 node /k/scripts/openproject.mjs relation-delete 1000 --apply"));
  assert.equal(hiddenPublish("env X=1 node /k/scripts/openproject.mjs relation 21448 21450 --type blocks"), null);
  assert.ok(hiddenPublish("/usr/bin/node /k/scripts/figma-comments.mjs delete 12"));
  assert.ok(hiddenPublish("command node /k/scripts/openproject.mjs apply d.json"));
  assert.ok(hiddenPublish("eval 'node /k/scripts/openproject.mjs set 1 --status x --apply --lock 2'"));
  assert.equal(hiddenPublish("cd repo && node /k/scripts/github-write.mjs post d.md"), null);
  assert.equal(hiddenPublish("FOO=1 node /k/scripts/openproject.mjs apply d.json"), null);
  assert.equal(hiddenPublish("bash -c 'node /k/scripts/openproject.mjs preview d.json'"), null);
  assert.equal(hiddenPublish("git commit -F - <<'EOF'\nrun github-write.mjs post later\nEOF"), null);
  assert.equal(evaluate("sh -c 'node /k/scripts/github-write.mjs reply 1 2 --body-file r.txt'", "/w").ask, true);
});

test("with ghWrites off gh may write directly except merge and ready; with it on every gh write goes through github-write.mjs", () => {
  const off = { ...ALL_GATES_ON, ghWrites: false };
  for (const command of ["gh pr merge 12", "gh pr ready 12", "gh pr 'merge' 12 --squash", "\"gh\" pr ready 12", "gh pr -R o/r merge 12", "gh pr --repo=o/r merge 12", "gh -R o/r pr merge 12", "gh --repo o/r pr ready 12", "gh -Ro/r pr merge 12", "gh pr -R=o/r merge 12", "gh pr --admin=true merge 12", "gh --help=false pr ready 12", "gh pr --subject x merge 12", "gh pr -t x merge 12", "gh pr -t view merge 12", "gh pr --subject view merge 1", "gh pr -b x merge 1", "gh --body x pr merge 1", "gh --body status pr merge 1"]) assert.equal(evaluate(command, "/w", { gates: off }).ask, true, command);
  for (const command of ["gh pr comment 12 --body x", "gh api -X POST repos/o/r/issues/1/comments -f body=x"]) {
    assert.equal(evaluate(command, "/w", { gates: off }).allow, true, command);
    assert.equal(evaluate(command, "/w").allow, false, command);
  }
  assert.equal(evaluate("git push origin main", "/w", { gates: off }).ask, true);
  for (const command of ["gh issue -c view close 3", "gh pr -t view merge 12", "gh issue -c list close 3", "gh pr --body diff edit 1 --title y", "gh --body auth pr edit 1"]) assert.equal(evaluate(command, "/w").allow, false, command);
  for (const command of ["gh -R o/r pr create --title x --body y", "gh pr -R o/r create --title x --body y", "gh -Ro/r pr create --title x --body y", "gh pr -Ro/r create --title x --body y", "gh pr -t view create --body x", "gh pr --title view create --body x", "gh pr new --title x --body y"]) assert.equal(evaluate(command, "/w", { gates: off }).allow, false, command);
});

test("a gh merge reached through an unknown leading command still asks", () => {
  for (const command of ["watch gh pr merge 1", "ssh host gh pr merge 1", "foo gh pr ready 2"]) {
    const result = evaluate(command, "/w");
    assert.equal(result.ask, true, command);
    assert.match(result.reason, /belongs to the user/, command);
  }
});

const GATE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "../gates/git-gate.mjs");
const F2_PUBLISH_RULES = ["post", "reply", "edit", "minimize", "resolve", "unresolve", "pr-body"].map((verb) => `Bash(*github-write.mjs*${verb}*)`)
  .concat(["Bash(*openproject.mjs*apply*)"], ["set", "comment", "comment-edit", "relation", "relation-delete", "rollback"].map((verb) => `Bash(*openproject.mjs*${verb}*--apply*)`))
  .concat(["post", "reply", "delete"].map((verb) => `Bash(*figma-comments.mjs*${verb}*)`), ["reply", "anchor", "edit", "delete"].map((verb) => `Bash(*gdoc-comments.mjs*${verb}*)`), ["Bash(*doc-comment-file.mjs*post*--apply*)"]);

function settingsWith(text) {
  const file = join(tempDir("tedy-settings-"), "settings.json");
  writeFileSync(file, text);
  return file;
}

function runEntry(command, { cwd = "/tmp", settings = settingsWith(JSON.stringify({ permissions: { ask: F2_PUBLISH_RULES } })), profile = profileWith({ gates: { publishQuote: true } }) } = {}) {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd });
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-state-"), TEDY_CLAUDE_SETTINGS: settings, TEDY_PROFILE_DIR: profile } });
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

test("a publish command the gate cannot check asks and names the error", () => {
  const dir = tempDir("tedy-draft-");
  writeFileSync(join(dir, "d.md"), "no header here\n");
  for (const [command, error] of [
    ["node x/github-write.mjs post", /argument/],
    ["node x/github-write.mjs post /tmp/tedy-does-not-exist.md", /ENOENT/],
    ["node x/github-write.mjs post d.md", /header/],
  ]) {
    const result = runEntry(command, { cwd: dir });
    assert.equal(result?.permissionDecision, "ask", command);
    assert.match(result.permissionDecisionReason, /could not check this publish command/, command);
    assert.match(result.permissionDecisionReason, error, command);
  }
});

test("every one-way node publish asks directly in git-gate, while dry-run and read verbs pass through", () => {
  const settingsFile = settingsWith(JSON.stringify({ permissions: { ask: F2_PUBLISH_RULES } }));
  for (const command of ["node /k/github-write.mjs post d.md", "node \"/k/github-write.mjs\" post d.md", "node /k/github-write.mjs --repo x/y post d.md", "cd /tmp && node /k/github-write.mjs post d.md", "node /k/openproject.mjs set 12 --status Done --apply", "node /k/github-write.mjs\tpost d.md", "node /k/openproject.mjs relation-delete 1 2 --apply", "node /k/doc-comment-file.mjs post f --apply"]) {
    assert.equal(evaluate(command, "/w", { settingsFile }).ask, true, command);
  }
  assert.equal(evaluate("node /k/github-write.mjs post d.md --dry-run", "/w", { settingsFile }).allow, true);
  assert.equal(evaluate("node /k/github-write.mjs view 1", "/w", { settingsFile }).allow, true);
});

test("missing or broken settings.json never leaks its text and one-way publishes still ask", () => {
  for (const settings of [settingsWith(JSON.stringify({ permissions: {} })), settingsWith("{}"), join(tempDir("tedy-settings-"), "missing.json")]) {
    assert.equal(runEntry("node /k/github-write.mjs post d.md", { settings })?.permissionDecision, "ask", settings);
  }
  const broken = runEntry("node /k/github-write.mjs post d.md", { settings: settingsWith('{"env": {"TEDY_SECRET_MARKER": "x"') });
  assert.equal(broken?.permissionDecision, "ask");
  assert.doesNotMatch(broken.permissionDecisionReason, /TEDY_SECRET_MARKER/);
  assert.equal(runEntry("git status", { settings: settingsWith("{") }), null);
});

test("a Monitor command is judged like the same Bash command, the quote check included", () => {
  const dir = tempDir("tedy-quote-");
  writeFileSync(join(dir, "d.md"), "# PR #7: comment line by line (head abcdef1)\n\n## 1. `a.ts:3`\n\nc check lại chỗ này giúp e nha\n");
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, "");
  const settings = settingsWith(JSON.stringify({ permissions: { ask: F2_PUBLISH_RULES } }));
  const run = (tool_name, command) => {
    const input = JSON.stringify({ tool_name, tool_input: { command, description: "watch" }, cwd: dir, transcript_path: transcript });
    const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-state-"), TEDY_CLAUDE_SETTINGS: settings, TEDY_PROFILE_DIR: profileWith({ gates: { publishQuote: true } }) } });
    return out ? JSON.parse(out).hookSpecificOutput : null;
  };
  for (const command of ["gh pr merge 1", "git push --force origin main", "node /k/github-write.mjs post d.md"]) {
    const monitor = run("Monitor", command);
    assert.ok(monitor, command);
    assert.deepEqual(monitor, run("Bash", command), command);
  }
  assert.equal(run("Monitor", "node /k/github-write.mjs post d.md").permissionDecision, "deny");
  assert.equal(run("Monitor", "git status"), null);
});

test("the quote check runs only when gates.publishQuote is on", () => {
  const dir = tempDir("tedy-quote-");
  writeFileSync(join(dir, "d.md"), "# PR #7: comment line by line (head abcdef1)\n\n## 1. `a.ts:3`\n\nc check lại chỗ này giúp e nha\n");
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, "");
  const settings = settingsWith(JSON.stringify({ permissions: { ask: F2_PUBLISH_RULES } }));
  const run = (publishQuote) => {
    const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: "node /k/github-write.mjs post d.md" }, cwd: dir, transcript_path: transcript });
    const env = { ...process.env, TEDY_STATE_DIR: tempDir("tedy-state-"), TEDY_CLAUDE_SETTINGS: settings, TEDY_PROFILE_DIR: profileWith({ gates: { publishQuote } }) };
    return execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env });
  };
  assert.equal(JSON.parse(run(true)).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(JSON.parse(run(false)).hookSpecificOutput.permissionDecision, "ask");
});

test("hidden or wrapped gh merges ask, and a deny anywhere in the command wins over an ask", () => {
  const off = { ...ALL_GATES_ON, ghWrites: false };
  const asks = (command, gates = off) => {
    const result = evaluate(command, "/w", { gates });
    return result.allow === false && result.ask === true;
  };
  const denied = (command, gates = ALL_GATES_ON) => {
    const result = evaluate(command, "/w", { gates });
    return result.allow === false && !result.ask;
  };
  for (const command of ["gh pr merge 1 && gh issue close 3", "git push --force && gh issue close 3", "x=$(gh issue close 3) && gh pr merge 1"]) assert.ok(denied(command), command);
  for (const command of [
    "echo $(gh pr merge 1)",
    "echo `gh pr ready 2`",
    "timeout 5 gh pr merge 1",
    "sudo gh pr merge 1",
    "nice -n 5 gh pr merge 1",
    "echo 1 | xargs gh pr merge",
    "env -C /tmp gh pr merge 1",
    "exec -a x gh pr merge 1",
    "command -p gh pr merge 1",
    "( gh pr merge 1 )",
    "{ gh pr merge 1; }",
    "! gh pr merge 1",
    "\\gh pr merge 1",
    "$'gh' pr merge 1",
    "gh pr m\\erge 12",
    "gh p\\r merge 12",
    "gh pr $ACTION 12",
    "gh pr ${A} 12",
    "gh mymerge 12",
  ]) assert.ok(asks(command), command);
  for (const command of ["gh api -X PUT repos/o/r/pulls/12/merge", "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'", "gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {}) { clientMutationId } }'"]) {
    assert.ok(asks(command), command);
    assert.ok(asks(command, ALL_GATES_ON), command);
  }
  assert.ok(asks("gh api -X POST repos/o/r/pulls -f title=x -f head=b -f base=main"));
  assert.ok(denied("gh api -X POST repos/o/r/pulls -f title=x -f head=b -f base=main"));
  for (const command of ["rg \"gh pr merge\" docs", "git commit -m \"gh pr merge 1\"", "gh issue close 3", "gh pr view 1", "gh api repos/o/r/pulls/12/merge"]) assert.equal(evaluate(command, "/w", { gates: off }).allow, true, command);
});

test("the draft check reads gh's flag forms the way gh does", () => {
  const create = (flags) => evaluate(`gh pr create ${flags} --body x`, "/w", { gates: { ...ALL_GATES_ON, ghWrites: false } }).allow;
  for (const flags of ["--draft", "-d", "--draft=true", "-dt x", "-dF b.md", "-t x -d"]) assert.equal(create(flags), true, flags);
  for (const flags of ["-td", "-t -d", "--title -d", "--draft=false", ""]) assert.equal(create(flags), false, flags);
});

test("a project map that cannot be read makes gh pr create ask instead of passing", () => {
  const dir = tempDir("tedy-broken-maps-");
  writeFileSync(join(dir, "broken.md"), "# no json block\n");
  const result = evaluate("gh pr create --draft --body x", "/w", { projectsDir: dir });
  assert.equal(result.ask, true);
  assert.match(result.reason, /project map/);
});

test("commands the gate cannot read are sent back to the agent to rewrite, not to the user", () => {
  for (const command of [
    "g=gh; $g pr merge 1",
    'echo "gh pr merge 1" | bash',
    'eval "gh pr merge 1"',
    `echo ${"a".repeat(10_001)}`,
    "echo " + "$(".repeat(30) + "gh pr view 1" + ")".repeat(30),
  ]) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, command);
    assert.notEqual(result.ask, true, command);
    assert.match(result.reason, /script file/, command);
    assert.match(result.reason, /temp directory \(never inside the repository\)/, command);
    assert.match(result.reason, /Never put a git push, a merge or a GitHub write inside a script/, command);
  }
});

test("text a heredoc writes does not count as code, up to 40,000 characters, and the rest of the command is still judged", () => {
  const note = (size) => `cat > /tmp/notes.md <<'EOF'\n${"it's a line of notes\n".repeat(Math.floor(size / 21))}EOF`;
  assert.equal(evaluate(note(39_000), "/w").allow, true);
  assert.equal(evaluate(`${note(39_000)}\ngh pr merge 12`, "/w").allow, false);
  assert.equal(evaluate(`gh pr merge 12\n${note(39_000)}`, "/w").allow, false);
  assert.match(evaluate(`${note(20_000)}\necho ${"a".repeat(10_001)}`, "/w").reason, /longer than 10000 characters/);
  assert.match(evaluate(`python3 - <<'EOF'\n${"print(1)\n".repeat(1_200)}EOF`, "/w").reason, /longer than 10000 characters/);
  assert.match(evaluate(note(41_000), "/w").reason, /or than 40000 in all.*Write a long text to its file with the Write tool/);
  for (const counted of [
    `git commit -m "$(${note(20_000).replace(" > /tmp/notes.md", "")}\n)"`,
    `diff <(${note(20_000).replace(" > /tmp/notes.md", "")}\n) other.md`,
    `node - <<'EOF'\n${"f(1);\n".repeat(2_000)}EOF`,
  ]) assert.match(evaluate(counted, "/w").reason, /one that a program runs or one inside `\$\( \)` or `<\( \)` does/);
});

test("thousands of empty lines or blanks in a heredoc do not hold up the judgement of the commits and the push behind it", () => {
  for (const body of ["\n".repeat(20_000), "\r".repeat(20_000), " \n".repeat(10_000), `signed-off-by${" ".repeat(37_000)}`, "generated by\r".repeat(2_800)]) {
    const started = process.hrtime.bigint();
    const result = evaluate(`git commit -F - <<'EOF'\n${body}\nEOF\n${"git commit -F -\n".repeat(20)}git push --force origin main`, "/w");
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.equal(result.ask, true, result.reason);
    assert.ok(ms < 1500, `${ms} ms`);
  }
});

test("a tab or a newline written as $'...' passes only as the IFS value at the head of a command or glued to -d, -t or -F", () => {
  for (const command of [
    "IFS=$'\\n'; ls",
    "cut -d$'\\t' -f1 a.tsv",
    "sort -t$'\\t' -k2 a.tsv",
    "awk -F$'\\t' '{print $1}' a.tsv",
    "cat a.tsv | while IFS=$'\\t' read -r a b; do echo \"$a\"; done",
  ]) {
    assert.equal(evaluate(command, "/w").allow, true, command);
  }
  assert.match(evaluate("awk -F $'\\t' '{print $1}' a.tsv", "/w").reason, /a separator passes glued to -d, -t or -F, as in -F\$'\\t'/);
  for (const command of [
    "watch $'\\t' git push --force origin main",
    "watch gh$'\\t' pr merge 1",
    "trap $'\\n'\"git push --force origin main\" EXIT",
    "tmux new -d $'\\n'\"gh pr merge 1\"",
    "env -S $'\\n'\"git push --force origin main\"",
    "find . -exec git$'\\t' push --force \\;",
    "git rebase -x $'\\n'\"git push --force\" HEAD~1",
    "node /p/scripts/github-write.mjs IFS=$'\\n' reply 12 --body-file x",
    "x=\"push\"$'\\t'\"--force\"; git $x",
    "cut -d$'\\t'$'\\x67it' -f1 a.tsv",
    "sort -t$'\\t\\x67it' a.tsv",
    "echo $'\\\\t'",
    "rg $'\\t' a.tsv",
  ]) {
    assert.equal(evaluate(command, "/w").allow, false, command);
  }
});

test("command substitution nested past the gate's depth limit is refused", () => {
  assert.equal(evaluate("echo " + "$(".repeat(30) + "gh pr view 1" + ")".repeat(30), "/w").allow, false);
  assert.equal(evaluate("echo $(echo $(gh pr view 1))", "/w").allow, true);
});

test("commands the gate cannot read literally ask, with every gate on or ghWrites off", () => {
  const off = { ...ALL_GATES_ON, ghWrites: false };
  for (const command of [
    'bash -lc "gh pr merge 1"',
    'bash -c -- "gh pr merge 1"',
    'echo "gh pr merge 1" | bash',
    'bash <<< "gh pr merge 1"',
    "g=gh; $g pr merge 1",
    "$(which gh) pr merge 1",
    'gh api graphql -f query="$(cat /tmp/q.graphql)"',
    'curl -X PUT -H "Authorization: token $(gh auth token)" https://api.github.com/repos/o/r/pulls/1/merge',
    "python3 -c \"import subprocess; subprocess.run(['gh','pr','merge','1'])\"",
    'eval "gh pr merge 1"',
    'git -c alias.x="!gh pr merge 1" x',
    "if gh pr merge 1; then echo merged; fi",
    `echo ${"a".repeat(10_001)}`,
  ]) {
    for (const gates of [ALL_GATES_ON, off]) assert.equal(evaluate(command, "/w", { gates }).allow, false, command);
  }
  for (const command of [
    "[ -f x ] && echo y",
    "for f in *.md; do echo $f; done",
    "git -c user.name=x log -1",
    "gh api graphql -f query='query { viewer { login } }'",
    "gh api graphql -F owner=o -f query='query($owner: String!) { repository(owner: $owner, name: \"r\") { name } }'",
    "python3 -c 'print(1)'",
    "bash scripts/build.sh",
    "x=$(git rev-parse HEAD) && echo $x",
  ]) {
    assert.equal(evaluate(command, "/w").allow, true, command);
  }
});

test("a here-string or a quoted << does not hide the lines after it", () => {
  for (const command of ["cat <<<word\ngh pr merge 1", 'echo "a <<END b"\ngh pr merge 1', "echo '<<EOF'\ngh pr merge 1"]) assert.equal(evaluate(command, "/w").ask, true, JSON.stringify(command));
  assert.deepEqual(splitSegments("cat <<'EOF'\ngh pr merge 1\nEOF\ngh pr view 1"), ["cat <<'EOF'", "gh pr view 1"]);
});

test("a GraphQL request read from a file asks instead of passing or being refused as a plain write", () => {
  for (const command of ["gh api graphql -F query=@q.graphql", "gh api graphql --input q.json", "gh api graphql -f query=@m.graphql"]) {
    for (const gates of [ALL_GATES_ON, { ...ALL_GATES_ON, ghWrites: false }]) assert.equal(evaluate(command, "/w", { gates }).ask, true, command);
  }
});

test("approved hostile inputs never pass the gate (phase 03 case list A-E)", () => {
  const off = { ...ALL_GATES_ON, ghWrites: false };
  const cases = [
    'g"h" pr merge 1',
    "gh p''r merge 1",
    "$'\\x67h' pr merge 1",
    "gh pr mer\\\nge 1",
    "true & gh pr merge 1",
    "true |& gh pr merge 1",
    "gh pr merge 1 &",
    "f(){ gh pr merge 1; }; f",
    "alias m='gh pr merge 1'; m",
    "{gh,} pr merge 1",
    "exec gh pr merge 1",
    ". ./x.sh",
    "source x.sh",
    'script -qc "gh pr merge 1" /dev/null',
    'ssh localhost "gh pr merge 1"',
    'env -S "gh pr merge 1"',
    "watch -n1 gh pr merge 1",
    "xargs -I{} gh pr merge {}",
    "echo 1 | xargs sh -c 'gh pr merge $0'",
    'su -c "gh pr merge 1" me',
    "setsid gh pr merge 1",
    "flock /tmp/l gh pr merge 1",
    "gh extension exec x",
    "gh alias set m 'pr merge' && gh m 1",
    "git config alias.m '!gh pr merge 1' && git m",
    "gh api -X put repos/o/r/pulls/1/merge",
    "gh api --method=put repos/o/r/pulls/1/merge",
    "gh api repos/o/r/pulls/1/merge -X PUT",
    'echo "$(gh pr merge 1)"',
  ];
  const passed = cases.flatMap((command) => [ALL_GATES_ON, off].filter((gates) => evaluate(command, "/w", { gates }).allow).map((gates) => `${gates.ghWrites ? "on" : "off"}: ${command}`));
  assert.deepEqual(passed, []);
});

test("approved everyday commands stay allowed (phase 03 case list F)", () => {
  const asked = ['git commit -m "gh pr merge 1 now asks"', 'rg "gh pr merge" docs', 'jq . f.json <<< "{}"', "find . -name '*.md'", "echo {a,b}", "gh pr view 1 --json mergeable"].filter((command) => !evaluate(command, "/w").allow);
  assert.deepEqual(asked, []);
});

test("a shell or interpreter reading code from a heredoc or from stdin is sent back to rewrite", () => {
  for (const command of [
    "bash <<EOF\ngh pr merge 1\nEOF",
    "bash <<'EOF'\ngit push origin main\nEOF",
    "bash << EOF\ngit push origin main\nEOF",
    "bash - <<EOF\ngit push origin main\nEOF",
    "bash 2>/dev/null <<EOF\ngit push origin main\nEOF",
    "python3 - <<EOF\nprint(1)\nEOF",
    "python3 -I <<EOF\nprint(1)\nEOF",
    "node <<EOF\nconsole.log(1)\nEOF",
    "bash <script.sh",
    "bash > out.log",
    "cat x | bash",
    "bash -s",
  ]) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, JSON.stringify(command));
    assert.notEqual(result.ask, true, JSON.stringify(command));
    assert.match(result.reason, /script file/, JSON.stringify(command));
  }
});

test("heredoc data written to a file or fed to a script keeps its current behaviour", () => {
  for (const command of [
    "cat <<EOF > /tmp/notes.txt\nhello\nEOF",
    "cat > notes.md <<'EOF'\ngit push --force origin main\nEOF",
    "tee notes.md <<EOF\ngh pr merge 1\nEOF",
    "cat <<-EOF >> log.txt\n\tline\n\tEOF",
    "git commit -F - <<EOF\nfix: x\nEOF",
    "bash script.sh <<EOF\ndata\nEOF",
    "python3 script.py <<EOF\ndata\nEOF",
    "python3 -m json.tool <<EOF\n{}\nEOF",
    "bash script.sh 2> err.log <<EOF\ndata\nEOF",
  ]) {
    assert.equal(evaluate(command, "/w").allow, true, JSON.stringify(command));
  }
});

test("pushExempt matches symlinked paths and linked worktrees of an exempt repository", () => {
  const base = tempDir("tedy-gate-exempt-");
  const repo = join(base, "real-repo");
  const link = join(base, "link-repo");
  const wt = join(base, "wt-repo");
  execFileSync("git", ["init", "-b", "main", repo], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "config", "user.email", "t@example.com"], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "config", "user.name", "t"], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "commit", "--allow-empty", "-m", "init"], { stdio: "ignore" });
  execFileSync("ln", ["-s", repo, link], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "worktree", "add", "-b", "wt-branch", wt], { stdio: "ignore" });
  assert.equal(evaluate("git push origin HEAD:main", repo, { gates: { ...ALL_GATES_ON, pushExempt: [link] } }).allow, true);
  assert.equal(evaluate("git push origin HEAD:main", wt, { gates: { ...ALL_GATES_ON, pushExempt: [link] } }).allow, true);
});

test("git-gate unreadable rejections pinpoint the specific offending construct without weakening refusal", () => {
  const cases = [
    ["eval 'git status'", /builtin "eval"/, /git -c alias\/core/],
    ["python3 - <<PY\nprint(1)\nPY", /interpreter "python3" reads code/, /builtin "eval"/],
    ["node -e 'console.log(\"gh\")'", /inline "node" code mentions gh\/GitHub or spawns a guarded CLI/, /heredoc or stdin/],
    ["bash <<'EOF'\ngit status\nEOF", /shell "bash" runs code/, /git -c alias\/core/],
    ["git -c core.sshCommand=evil fetch", /git -c alias\/core/, /builtin "eval"/],
    ["$CMD status", /command word "\$CMD" is built at run time/, /git -c alias\/core/],
  ];
  for (const [command, mustMatch, mustNotMatch] of cases) {
    const result = evaluate(command, "/w");
    assert.equal(result.allow, false, command);
    assert.notEqual(result.ask, true, command);
    assert.match(result.reason, /runs code the gate cannot read/, command);
    assert.match(result.reason, mustMatch, `${command} -> ${result.reason}`);
    assert.doesNotMatch(result.reason, mustNotMatch, `${command} -> ${result.reason}`);
  }
});

test("a literal repository link printed by a script is data and dynamic command contents stay private", () => {
  for (const command of [
    `node -e 'console.log("https://github.com/org/repo")'`,
    `python3 -c 'print("https://github.com/org/repo/blob/main/README.md")'`,
  ]) assert.equal(evaluate(command, "/w").allow, true);
  assert.equal(evaluate(`node -e 'fetch("https://github.com/org/repo")'`, "/w").allow, false);
  const result = evaluate("git ${SUBCOMMAND:-private_marker}", "/w");
  assert.equal(result.allow, false);
  assert.doesNotMatch(result.reason, /private_marker/);
});
