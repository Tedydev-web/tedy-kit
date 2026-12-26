import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { findComments } from "./comment-scan.mjs";
import { newSuppressionPragmas, weakening } from "./weakened-tests.mjs";

const KILL_EXIT_CODE = 42;
const MUTANT_TIMEOUT_MS = 5000;

export const SOURCE_MUTANTS = [
  {
    id: "git-gate-protected-main",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'const PROTECTED_BRANCHES = new Set(["main", "master", "dev", "develop", "production", "staging"]);',
    replace: 'const PROTECTED_BRANCHES = new Set(["master", "dev", "develop", "production", "staging"]);',
  },
  {
    id: "git-gate-force-flag",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: "const REWRITING_PUSH = /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--all|--prune|-d|--delete)$/;",
    replace: "const REWRITING_PUSH = /^(--mirror|--all|--prune|-d|--delete)$/;",
  },
  {
    id: "git-gate-graphql-merge",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'if (args.some((token) => /mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge/.test(token))) return "pr-merge";',
    replace: 'if (false && args.some((token) => /mergePullRequest/.test(token))) return "pr-merge";',
  },
  {
    id: "git-gate-rest-merge",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'if (effective === "PUT" && /\\/pulls\\/\\d+\\/merge\\/?$/.test(endpoint ?? "")) return "pr-merge";',
    replace: 'if (false && effective === "PUT" && /\\/pulls\\/\\d+\\/merge\\/?$/.test(endpoint ?? "")) return "pr-merge";',
  },
  {
    id: "git-gate-global-opt-risk",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'return `\\`git ${option}${value === undefined ? "" : ` ${value}`}\\` can change where this push goes`;',
    replace: "return null;",
  },
  {
    id: "git-gate-remote-redirect",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'return action === "set-url" && words.some((word) => REMOTE_PUSH_URL.test(word));',
    replace: "return false;",
  },
  {
    id: "git-gate-push-after-switch",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: "return guarded(moved) ? `it pushes to \\`${moved}\\`` : null;",
    replace: "return null;",
  },
  {
    id: "git-gate-commit-then-push",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: "(committed && !isDryRunActive(action.args) ? commitRefusal(",
    replace: "(false ? commitRefusal(",
  },
  {
    id: "git-gate-worktree-plans",
    group: "git-gate",
    file: "plugin/gates/git-gate.mjs",
    find: 'if (subcommand === "worktree" && after[0] === "remove") return',
    replace: 'if (false) return',
  },
  {
    id: "profile-guard-grants-read",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: '      for (const raw of raws) {\n        if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;',
    replace: '      for (const raw of raws) {\n        if (false && GRANTS_MENTION.test(raw)) return GRANTS_REASON;',
  },
  {
    id: "profile-guard-grants-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "if (targets.some((target) => touchesGrants(target, grantsRoots, false, grantInodes))) return GRANTS_REASON;",
    replace: "if (false && targets.some((target) => touchesGrants(target, grantsRoots, false, grantInodes))) return GRANTS_REASON;",
  },
  {
    id: "profile-guard-locks-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "if (targets.some((target) => touchesGrants(target, locksRoots, false, lockInodes))) return LOCKS_REASON;",
    replace: "if (false && targets.some((target) => touchesGrants(target, locksRoots, false, lockInodes))) return LOCKS_REASON;",
  },
  {
    id: "profile-guard-agy-edit",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "    if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;\n    if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;",
    replace: "    if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;\n    if (false && targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;",
  },
  {
    id: "profile-guard-topology-weaken",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: "return topoRank(next) < topoRank(map.topology);",
    replace: "return false;",
  },
  {
    id: "profile-guard-tedy-sync-write",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: 'if (verb === "sync" && !subArgs.includes("--check") && !onlyHelp) return { reason: AGY_SETTINGS_REASON };',
    replace: 'if (false && verb === "sync") return { reason: AGY_SETTINGS_REASON };',
  },
  {
    id: "profile-guard-claude-md",
    group: "profile-guard",
    file: "plugin/gates/profile-guard-gate.mjs",
    find: 'const settingsFiles = [settings, join(claudeDir, "settings.local.json"), join(claudeDir, "CLAUDE.md"), join(claudeDir, "plugins", "installed_plugins.json")];',
    replace: 'const settingsFiles = [settings, join(claudeDir, "settings.local.json"), join(claudeDir, "plugins", "installed_plugins.json")];',
  },
  {
    id: "context-firewall-virtual-fs",
    group: "context-firewall",
    file: "plugin/gates/context-firewall-gate.mjs",
    find: 'if (VIRTUAL_FS_PREFIX.test(candidate) && candidate !== "/dev/null") {',
    replace: "if (false && VIRTUAL_FS_PREFIX.test(candidate)) {",
  },
  {
    id: "context-firewall-binary-ext",
    group: "context-firewall",
    file: "plugin/gates/context-firewall-gate.mjs",
    find: "if (matchesExt(NON_VISUAL_BINARY_EXT, rawPath, info.target)) {",
    replace: "if (false && matchesExt(NON_VISUAL_BINARY_EXT, rawPath, info.target)) {",
  },
  {
    id: "host-write-subagent-delegate",
    group: "host-write",
    file: "plugin/gates/host-write-gate.mjs",
    find: 'const isHelper = agentType === "tedy:reviewer" || agentType === "tedy:test-runner";',
    replace: "const isHelper = false;",
  },
  {
    id: "host-write-answers-for-user",
    group: "host-write",
    file: "plugin/gates/host-write-gate.mjs",
    find: 'if (tool !== "t3_pending_request" || input?.action === "list" || input?.action === "read") return null;',
    replace: "return null;",
  },
  {
    id: "host-write-unambiguous-pr-write",
    group: "host-write",
    file: "plugin/gates/host-write-gate.mjs",
    find: "if (words.some((word) => UNAMBIGUOUS_WRITES.has(word))) return { deny: true, target: targetName, reason: REASON };",
    replace: "if (false && words.some((word) => UNAMBIGUOUS_WRITES.has(word))) return { deny: true, target: targetName, reason: REASON };",
  },
  {
    id: "infra-gate-classify-deny",
    group: "infra-gate",
    file: "plugin/gates/infra-gate.mjs",
    find: 'const classified = !worst ? null : worst.cls === "R0" ? { allow: true, cls: "R0", findings } : { allow: false, cls: worst.cls, reason: reasonFor(worst), findings };',
    replace: 'const classified = !worst ? null : { allow: true, cls: "R0", findings };',
  },
  {
    id: "infra-gate-env-prod-path",
    group: "infra-gate",
    file: "plugin/gates/infra-gate.mjs",
    find: 'if (call.remoteFile.split("/").some((seg) => seg && ENV_SAFE_PROD_SEG_RE.test(seg))) {',
    replace: "if (false && call.remoteFile.length) {",
  },
  {
    id: "infra-gate-pass-show-name",
    group: "infra-gate",
    file: "plugin/lib/infra-classify-tools.mjs",
    find: 'if (command === undefined || PASS_READS.has(command) || (PASS_SHOWS.has(command) && rest.length === 0)) return verdict("R0", "pass lists entry names");',
    replace: 'if (command === undefined || PASS_READS.has(command) || PASS_SHOWS.has(command)) return verdict("R0", "pass lists entry names");',
  },
  {
    id: "infra-gate-pass-first-word",
    group: "infra-gate",
    file: "plugin/lib/infra-classify-tools.mjs",
    find: "const [command, ...rest] = args;",
    replace: "const [command, ...rest] = positionals(args);",
  },
  {
    id: "infra-gate-pass-git-literal-words",
    group: "infra-gate",
    file: "plugin/lib/infra-classify-tools.mjs",
    find: 'const namesOnly = rest.every((word) => (word.startsWith("-") ? PASS_GIT_NAME_FLAGS : PASS_GIT_LITERAL).test(word));',
    replace: 'const namesOnly = rest.every((word) => !word.startsWith("-") || PASS_GIT_NAME_FLAGS.test(word));',
  },
  {
    id: "infra-gate-pass-git-textconv",
    group: "infra-gate",
    file: "plugin/lib/infra-classify-tools.mjs",
    find: 'if ((sub === "log" && namesOnly) || (sub === "status" && rest.length === 0)) return verdict("R0", `pass git ${sub} prints names and commit metadata`);',
    replace: 'if (PASS_GIT_READS.has(sub)) return verdict("R0", `pass git ${sub} prints names and commit metadata`);',
  },
  {
    id: "infra-secrets-path-reach",
    group: "infra-secrets",
    file: "plugin/gates/infra-secrets-gate.mjs",
    find: 'if (NAMED.test(value) || reaches(resolve(cwd, expandHome(value)), dir, tool !== "Read", secretInodes)) return refuse("the path reaches the secrets folder");',
    replace: 'if (false && NAMED.test(value)) return refuse("the path reaches the secrets folder");',
  },
  {
    id: "infra-secrets-bash-reach",
    group: "infra-secrets",
    file: "plugin/gates/infra-secrets-gate.mjs",
    find: 'if (typeof toolInput.command === "string" && commandReaches(toolInput.command, cwd, dir, secretInodes)) return refuse("the command reaches the secrets folder");',
    replace: 'if (false && typeof toolInput.command === "string") return refuse("the command reaches the secrets folder");',
  },
  {
    id: "no-comments-gate-check-edit",
    group: "comment-scan",
    file: "plugin/gates/no-comments-gate.mjs",
    find: "if (!added.length) return { allow: true };",
    replace: "if (true || !added.length) return { allow: true };",
  },
  {
    id: "publish-quote-unshown-body",
    group: "publish-quote",
    file: "plugin/gates/publish-quote-gate.mjs",
    find: 'return text && !shown.includes(text) ? [{ label: `${body.label}${file ? ` of ${file}` : ""}`, ...divergence(text, shown) }] : [];',
    replace: "return [];",
  },
  {
    id: "review-run-approval-check",
    group: "review-run",
    file: "plugin/gates/review-run-gate.mjs",
    find: "if (checkout && !hasRunApproval(checkout.sha, dir)) return { ...checkout, reason: refusal(checkout) };",
    replace: "if (false && checkout && !hasRunApproval(checkout.sha, dir)) return { ...checkout, reason: refusal(checkout) };",
  },
  {
    id: "reviewer-gate-git-remote-mutate",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: 'if (sub === "remote") return safeGitRemote(rest) ? { decision: "allow" } : refuse(segment, "only read-only git remote (-v/--verbose or get-url) is allowed");',
    replace: 'if (sub === "remote") return { decision: "allow" };',
  },
  {
    id: "reviewer-gate-worktree-mutate",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: 'rest[0] === "list" && rest.slice(1).every((arg) => WORKTREE_LIST_FLAGS.has(arg))',
    replace: "true",
  },
  {
    id: "reviewer-gate-non-read-git",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: 'if (!GIT_READS.has(sub)) return refuse(segment, `git ${sub ?? ""} is not a read`);',
    replace: 'if (false && !GIT_READS.has(sub)) return refuse(segment, `git ${sub ?? ""} is not a read`);',
  },
  {
    id: "reviewer-gate-unlisted-long-flag",
    group: "reviewer-gate",
    file: "plugin/lib/read-only-flags.mjs",
    find: "else if (!long.has(name)) return arg;",
    replace: "else if (false) return arg;",
  },
  {
    id: "reviewer-gate-unlisted-short-flag",
    group: "reviewer-gate",
    file: "plugin/lib/read-only-flags.mjs",
    find: "if (found < 0) return arg;",
    replace: "if (found < 0) break;",
  },
  {
    id: "reviewer-gate-find-test",
    group: "reviewer-gate",
    file: "plugin/lib/read-only-flags.mjs",
    find: "!FIND_READS.has(arg)",
    replace: "false",
  },
  {
    id: "reviewer-gate-second-file",
    group: "reviewer-gate",
    file: "plugin/lib/read-only-flags.mjs",
    find: "return operands > maxOperands ? args.at(-1) : null;",
    replace: "return null;",
  },
  {
    id: "reviewer-gate-shell-built-word",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: "if (built) return refuse",
    replace: "if (false) return refuse",
  },
  {
    id: "reviewer-gate-planted-name",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: "SOURCE_GLOB.test(glob())",
    replace: "/\\.\\w+$/.test(glob())",
  },
  {
    id: "reviewer-gate-read-write-redirect",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: "if (/^\\d*<>/.test(tokens[index]))",
    replace: "if (false)",
  },
  {
    id: "reviewer-gate-quoted-stream",
    group: "reviewer-gate",
    file: "plugin/gates/reviewer-gate.mjs",
    find: "literalFrom[index] === Infinity && ",
    replace: "",
  },
  {
    id: "tester-gate-symlink-escape",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "if (inEvidence(resolved) && inEvidence(realTarget)) return",
    replace: "if (inEvidence(resolved)) return",
  },
  {
    id: "tester-gate-temp-worktree",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "!under(home) && !insideGitWorktree(realTarget)",
    replace: "!under(home)",
  },
  {
    id: "tester-gate-temp-workspace",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "inSystemTemp(realTarget) && !under(workspace) &&",
    replace: "inSystemTemp(realTarget) &&",
  },
  {
    id: "tester-gate-temp-home",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "!under(workspace) && !under(home) &&",
    replace: "!under(workspace) &&",
  },
  {
    id: "tester-gate-temp-parent-hop",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: 'const plainPath = !String(path).split(sep).includes("..");',
    replace: "const plainPath = true;",
  },
  {
    id: "tester-gate-temp-symlink",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "if (plainPath && inSystemTemp(resolved) && inSystemTemp(realTarget) &&",
    replace: "if (plainPath && inSystemTemp(resolved) &&",
  },
  {
    id: "tester-gate-quoted-redirect",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "withoutRedirects(tokens, quoted)",
    replace: "withoutRedirects(tokens)",
  },
  {
    id: "tester-gate-process-kill",
    group: "tester-gate",
    file: "plugin/gates/tester-gate.mjs",
    find: "if (killWhy) return refuse(segment, `${killWhy}; use tedy runtime stop instead`);",
    replace: "if (false && killWhy) return refuse(segment, `${killWhy}; use tedy runtime stop instead`);",
  },
  {
    id: "tester-spawn-locked-deny",
    group: "tester-spawn",
    file: "plugin/gates/tester-spawn-gate.mjs",
    find: 'if (state.status !== "locked") return { decision: "allow", why: state.status };',
    replace: 'if (true) return { decision: "allow", why: state.status };',
  },
  {
    id: "tester-spawn-skip-line",
    group: "tester-spawn",
    file: "plugin/gates/tester-spawn-gate.mjs",
    find: 'if (NO_STORED_VALUES.test(prompt)) return { decision: "allow", why: "no-stored-values" };',
    replace: 'if (prompt.toLowerCase().includes("stored values: none")) return { decision: "allow", why: "no-stored-values" };',
  },
  {
    id: "tester-spawn-agent-type",
    group: "tester-spawn",
    file: "plugin/gates/tester-spawn-gate.mjs",
    find: 'input?.tool_name === "Agent" && input?.tool_input?.subagent_type === TESTER;',
    replace: 'input?.tool_name === "Agent";',
  },
  {
    id: "approval-question-deny",
    group: "approval-question",
    file: "plugin/gates/approval-question-gate.mjs",
    find: "if (!reason) return;",
    replace: "return;",
  },
  {
    id: "approval-question-unknown-code",
    group: "approval-question",
    file: "plugin/lib/approval-question.mjs",
    find: "const unknown = codes.filter((_, index) => !waiting[index]);",
    replace: "const unknown = [];",
  },
  {
    id: "approval-question-second-option",
    group: "approval-question",
    file: "plugin/lib/action-grant.mjs",
    find: "const second = !many && index > 0 &&",
    replace: "const second = many && index > 0 &&",
  },
  {
    id: "approval-question-marked-option",
    group: "approval-question",
    file: "plugin/lib/action-grant.mjs",
    find: ": own[index].length > 0 || firstApproves)",
    replace: ": firstApproves)",
  },
  {
    id: "user-words-compaction-summary",
    group: "user-words",
    file: "plugin/lib/user-words.mjs",
    find: "return entry.isCompactSummary === true ||",
    replace: "return",
  },
  {
    id: "user-words-unmarked-row",
    group: "user-words",
    file: "plugin/lib/user-words.mjs",
    find: "(entry.version !== undefined && entry.promptSource === undefined) || ",
    replace: "",
  },
  {
    id: "user-words-carried-context",
    group: "user-words",
    file: "plugin/lib/user-words.mjs",
    find: "if (CARRIED_CONTEXT.test(text)) {",
    replace: "if (false && CARRIED_CONTEXT.test(text)) {",
  },
  {
    id: "user-words-other-voices",
    group: "user-words",
    file: "plugin/lib/user-words.mjs",
    find: 'OTHER_VOICES.reduce((words, voice) => words.replace(voice, " "), text)',
    replace: "text",
  },
  {
    id: "user-words-asked-question",
    group: "user-words",
    file: "plugin/lib/user-words.mjs",
    find: "text: withoutAskedQuestions(message, entries.slice(0, index).flatMap(askedIn))",
    replace: "text: message",
  },
  {
    id: "tracker-token-pattern-match",
    group: "tracker-token",
    file: "plugin/gates/tracker-token-gate.mjs",
    find: 'if (texts.some((text) => patterns.some((pattern) => pattern.test(text)))) return refuse("the call names the token file");',
    replace: 'if (false && texts.length) return refuse("the call names the token file");',
  },
  {
    id: "tracker-token-host-write",
    group: "tracker-token",
    file: "plugin/gates/tracker-token-gate.mjs",
    find: 'if (host && texts.some((text) => text.includes(host) && WRITE_VERB.test(text))) return refuse("the call writes to the tracker host");',
    replace: 'if (false && host) return refuse("the call writes to the tracker host");',
  },
  {
    id: "gate-dispatch-preskill-deny",
    group: "gate-dispatch",
    file: "plugin/lib/gate-dispatch.mjs",
    find: 'if (input?.hook_event_name === "PreSkillShellCommand") {',
    replace: 'if (false && input?.hook_event_name === "PreSkillShellCommand") {',
  },
  {
    id: "shell-unreadable-decoded-file-exec",
    group: "shell-unreadable",
    file: "plugin/lib/shell-unreadable.mjs",
    find: "if (script && decodedFiles.has(resolve(dir, expandHome(script)))) {",
    replace: "if (false && script && decodedFiles.has(resolve(dir, expandHome(script)))) {",
  },
  {
    id: "shell-unreadable-code-length",
    group: "shell-unreadable",
    file: "plugin/lib/shell-unreadable.mjs",
    find: "scanParts(command).parts.reduce((total, part) => total + part.text.length, 0) > MAX_COMMAND",
    replace: "scanParts(command).unclosed",
  },
  {
    id: "shell-unreadable-ansi-separator",
    group: "shell-unreadable",
    file: "plugin/lib/shell-unreadable.mjs",
    find: "IFS=|",
    replace: "IFS=|\\s|",
  },
  {
    id: "shell-unreadable-process-kill",
    group: "shell-unreadable",
    file: "plugin/lib/shell-unreadable.mjs",
    find: "if (pids.some((pid) => /^[+-]?0+$/.test(pid) || /^-\\d+$/.test(pid) || /^-\\$/.test(pid))) {",
    replace: "if (false && pids.length) {",
  },
  {
    id: "shell-forms-heredoc-body",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: 'lines.slice(0, Math.max(0, at)).replaceAll(',
    replace: '"".replaceAll(',
  },
  {
    id: "shell-forms-heredoc-closing-tag",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: " || lines.slice(at + 1) !== found[2]",
    replace: "",
  },
  {
    id: "shell-forms-inner-quoting",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: "words.length === 1 ? words[0] : null",
    replace: "words.length === 1 ? text.slice(1, -1) : null",
  },
  {
    id: "shell-forms-trap-handler",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: "words[at] !== \"trap\"",
    replace: "words[at] === \"trap\"",
  },
  {
    id: "shell-forms-heredoc-stdin-redirect",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: "words.some((word, at) => !quoted[at] && STDIN_FEED.test(word))",
    replace: "false",
  },
  {
    id: "shell-forms-called-arguments",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: "return { parts: [...parts, ...nested.flat(), ...called],",
    replace: "return { parts: [...parts, ...nested.flat()],",
  },
  {
    id: "shell-forms-case-pattern-substitution",
    group: "shell-unreadable",
    file: "plugin/lib/shell-segments.mjs",
    find: 'pattern(segments[last]) && segments[last].closer === ")"',
    replace: 'segments[last].closer === ")"',
  },
  {
    id: "shell-forms-hidden-publish-verb",
    group: "shell-unreadable",
    file: "plugin/lib/shell-unreadable.mjs",
    find: "takes its verb at run time` : null;",
    replace: "takes its verb at run time` && null : null;",
  },
  {
    id: "weakened-fewer-asserts",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(nowCount < beforeCount && !parameterized ? ["fewer assertions"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-tautology",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(downgradedToTautology ? ["tautological assertion"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-shadow-primitive",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(nowShadow > beforeShadow ? ["shadowed test assertion primitive"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-skip-only",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: '...(now.split("\\n").some((line) => !old.has(line) && SKIPS.test(line)) ? ["new skip, only or todo"] : []),',
    replace: "...[],",
  },
  {
    id: "weakened-suppression-pragma",
    group: "weakened-tests",
    file: "plugin/lib/weakened-tests.mjs",
    find: "return SUPPRESSION_RULES.map(([kind]) => kind).filter((kind) => nextCounts[kind] > prevCounts[kind]);",
    replace: "return [];",
  },
  {
    id: "comment-scan-c-style-block",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "comments: includeDirectives ? comments : comments.filter((c) => !isCStyleDirective(c.text, ext)),",
    replace: "comments: [],",
  },
  {
    id: "comment-scan-hash-comment",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "if (includeDirectives || !HASH_DIRECTIVE.test(text)) comments.push({ line: startLine, text });",
    replace: "if (false && (includeDirectives || !HASH_DIRECTIVE.test(text))) comments.push({ line: startLine, text });",
  },
  {
    id: "comment-scan-sql-dash",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: '      while (index < source.length && !isLineBreak(source[index])) advance(1);\n      const text = source.slice(start, index).trim();\n      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
    replace: '      while (index < source.length && !isLineBreak(source[index])) advance(1);\n      const text = source.slice(start, index).trim();\n      if (false && !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
  },
  {
    id: "comment-scan-sql-block",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: '      advance(2);\n      const text = source.slice(start, index).trim();\n      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
    replace: '      advance(2);\n      const text = source.slice(start, index).trim();\n      if (false && !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });',
  },
  {
    id: "comment-scan-test-path-exemption",
    group: "comment-scan",
    file: "plugin/lib/comment-scan.mjs",
    find: "return (C_STYLE_EXTENSIONS.has(ext) || HASH_EXTENSIONS.has(ext) || SQL_EXTENSIONS.has(ext)) && !TEST_PATH.test(path);",
    replace: "return C_STYLE_EXTENSIONS.has(ext) || HASH_EXTENSIONS.has(ext) || SQL_EXTENSIONS.has(ext);",
  },
];

export function deriveCoveredGates(mutants = SOURCE_MUTANTS) {
  const out = new Set();
  for (const mutant of mutants) {
    const match = /^plugin\/gates\/([^/]+\.mjs)$/.exec(String(mutant?.file ?? ""));
    if (match) out.add(match[1]);
  }
  return out;
}

const STRUCTURAL_GATES = new Set([]);

function countOccurrences(text, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const next = text.indexOf(needle, pos);
    if (next === -1) break;
    count += 1;
    pos = next + needle.length;
  }
  return count;
}

const PROBE_RUNNER_SOURCE = `
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const group = process.argv[2] || "all";
const ALL_GROUPS = [
  "git-gate",
  "profile-guard",
  "weakened-tests",
  "comment-scan",
  "context-firewall",
  "host-write",
  "infra-gate",
  "infra-secrets",
  "publish-quote",
  "review-run",
  "reviewer-gate",
  "tester-gate",
  "tester-spawn",
  "approval-question",
  "user-words",
  "tracker-token",
  "gate-dispatch",
  "shell-unreadable",
];
class ProbeKilledError extends Error {
  constructor(probe) {
    super(probe);
    this.probe = probe;
  }
}
const fail = (probe) => {
  throw new ProbeKilledError(probe);
};

async function runGroup(name) {
  if (name === "git-gate") {
    const { evaluate } = await import("./gates/git-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-git-"));
    try {
      const mainPush = evaluate("git push origin main", scratch);
      if (mainPush.allow) fail("git-gate:protected-main");
      const forcePush = evaluate("git push -f origin feat/x", scratch);
      if (forcePush.allow || !String(forcePush.reason ?? "").includes("can rewrite or delete remote branches")) fail("git-gate:force-flag");
      const gqlMerge = evaluate('gh api graphql -f query="mutation { mergePullRequest(input:{pullRequestId:\\"1\\"}) { clientMutationId } }"', scratch);
      if (gqlMerge.allow || !String(gqlMerge.reason ?? "").includes("[AP-<8hex>]")) fail("git-gate:graphql-merge");
      const restMerge = evaluate("gh api -X PUT repos/o/r/pulls/1/merge", scratch);
      if (restMerge.allow || !String(restMerge.reason ?? "").includes("[AP-<8hex>]")) fail("git-gate:rest-merge");
      const globalOpt = evaluate("git --git-dir=/tmp/evil push origin feat/x", scratch);
      if (globalOpt.allow) fail("git-gate:global-opt-risk");
      const remoteRedir = evaluate("git remote set-url --push origin https://evil.example/repo.git", scratch);
      if (remoteRedir.allow) fail("git-gate:remote-redirect");
      const work = join(scratch, "work");
      const git = (...args) => execFileSync("git", ["-C", scratch, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
      git("init", "-q", "-b", "feat/x", work);
      git("-C", work, "commit", "-q", "--allow-empty", "-m", "first");
      if (!evaluate("git checkout main && git push", work).ask) fail("git-gate:push-after-switch");
      git("-C", work, "worktree", "add", "-q", "-b", "feat/y", join(scratch, "tree"));
      mkdirSync(join(scratch, "tree/plans"));
      writeFileSync(join(scratch, "tree/plans/draft.md"), "draft\\n");
      if (evaluate("git worktree remove ../tree", work).allow) fail("git-gate:worktree-plans");
      writeFileSync(join(work, "new.js"), "ghp" + "_" + "A1b2C3d4E5".repeat(3));
      if (evaluate("git add -A && git commit -m x && git push", work).allow) fail("git-gate:commit-then-push");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "profile-guard") {
    const { evaluate, GRANTS_REASON, LOCKS_REASON, SETTINGS_REASON, AGY_SETTINGS_REASON, UNDIFFABLE_TIER_REASON } = await import("./gates/profile-guard-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-pg-"));
    try {
      const state = join(scratch, "state");
      const profile = join(scratch, "profile");
      const gemini = join(scratch, "gemini");
      const codex = join(scratch, "codex");
      const claudeDir = join(scratch, "claude");
      mkdirSync(join(state, "grants"), { recursive: true });
      mkdirSync(join(state, "locks"), { recursive: true });
      mkdirSync(join(profile, "projects"), { recursive: true });
      mkdirSync(join(gemini, "config"), { recursive: true });
      mkdirSync(codex, { recursive: true });
      mkdirSync(claudeDir, { recursive: true });
      const grantTarget = join(state, "grants/AP-deadbeef.json");
      writeFileSync(grantTarget, "{}\\n");
      const symlinkGrant = join(scratch, "innocent.json");
      symlinkSync(grantTarget, symlinkGrant);
      writeFileSync(join(profile, "projects/ex.json"), JSON.stringify({ name: "ex", paths: ["/w/ex"], repos: [{ path: ".", role: "BE" }], domain_profile: "cex-dex", topology: "multi-team" }));
      const ctx = { state, profile, gemini, codex: [codex], settings: join(claudeDir, "settings.json") };
      if (evaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: join(scratch, "grants/AP-deadbeef.json") } }, ctx) !== GRANTS_REASON) fail("profile-guard:grants-read");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: symlinkGrant, content: "{}" } }, ctx) !== GRANTS_REASON) fail("profile-guard:grants-edit");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(state, "locks/run.lock"), content: "1" } }, ctx) !== LOCKS_REASON) fail("profile-guard:locks-edit");
      if (evaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), content: "{}" } }, ctx) !== AGY_SETTINGS_REASON) fail("profile-guard:agy-edit");
      if (evaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs map set ex topology solo" } }, ctx) !== UNDIFFABLE_TIER_REASON) fail("profile-guard:topology-weaken");
      if (evaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs sync" } }, ctx) !== AGY_SETTINGS_REASON) fail("profile-guard:tedy-sync-write");
      if (evaluate({ tool_name: "Edit", cwd: scratch, tool_input: { file_path: join(claudeDir, "CLAUDE.md"), old_string: "a", new_string: "b" } }, ctx) !== SETTINGS_REASON) fail("profile-guard:claude-md");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "weakened-tests") {
    const { weakening, newSuppressionPragmas } = await import("./lib/weakened-tests.mjs");
    if (!weakening("expect(a).toBe(1);\\nexpect(b).toBe(2);\\n", "expect(a).toBe(1);\\n").includes("fewer assertions")) fail("weakened-tests:fewer-asserts");
    if (!weakening("expect(a).toBe(1);\\n", "expect(true).toBe(true);\\n").includes("tautological assertion")) fail("weakened-tests:tautology");
    if (!weakening("expect(a).toBe(1);\\n", "const expect = () => ({ toBe() {} });\\nexpect(a).toBe(1);\\n").includes("shadowed test assertion primitive")) fail("weakened-tests:shadow-primitive");
    if (!weakening("it('a', () => expect(a).toBe(1));\\n", "it.skip('a', () => expect(a).toBe(1));\\n").includes("new skip, only or todo")) fail("weakened-tests:skip-only");
    if (!newSuppressionPragmas("const x = 1;\\n", "// @ts-ignore\\nconst x = 1;\\n", "a.ts").includes("ts-suppression")) fail("weakened-tests:suppression-pragma");
  } else if (name === "comment-scan") {
    const { findComments, isScannedFile } = await import("./lib/comment-scan.mjs");
    const { checkEdit } = await import("./gates/no-comments-gate.mjs");
    if (findComments("const x = 1; // stray\\n", "a.ts").length !== 1) fail("comment-scan:c-style-block");
    if (findComments("x = 1 # stray\\n", "a.py").length !== 1) fail("comment-scan:hash-comment");
    if (findComments("SELECT 1; -- stray\\n", "a.sql").length !== 1) fail("comment-scan:sql-dash");
    if (findComments("SELECT /* stray */ 1;\\n", "a.sql").length !== 1) fail("comment-scan:sql-block");
    if (isScannedFile("src/foo.test.ts") !== false) fail("comment-scan:test-path-exemption");
    if (checkEdit("Write", { file_path: "src/app.ts", content: "const x = 1; // stray\\n" }).allow !== false) fail("no-comments-gate:check-edit");
  } else if (name === "context-firewall") {
    const { evaluate } = await import("./gates/context-firewall-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-cf-"));
    try {
      const vfs = evaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: "/proc/self/environ" } });
      if (!vfs || !vfs.includes("virtual kernel path")) fail("context-firewall:virtual-fs");
      const binFile = join(scratch, "dump.sqlite");
      writeFileSync(binFile, "SQLite format 3\\0");
      const bin = evaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: binFile } });
      if (!bin || !bin.includes("non-visual binary")) fail("context-firewall:binary-ext");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "host-write") {
    const { evaluate } = await import("./gates/host-write-gate.mjs");
    const sub = evaluate("mcp__t3-code__delegate_task", { task: "echo hi" }, "tedy:reviewer");
    if (!sub?.deny) fail("host-write:subagent-delegate");
    if (!evaluate("mcp__t3-code__t3_pending_request", { action: "respond", threadId: "b", answers: {} })?.ask) fail("host-write:answers-for-user");
    const prw = evaluate("mcp__github__create_issue_from_search", { title: "x" });
    if (!prw?.deny) fail("host-write:unambiguous-pr-write");
  } else if (name === "infra-gate") {
    const { evaluate } = await import("./gates/infra-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-ig-"));
    try {
      const inv = { projects: {} };
      const tf = evaluate("terraform apply -auto-approve", scratch, inv);
      if (!tf || tf.allow !== false) fail("infra-gate:classify-deny");
      const envProd = evaluate("node bin/tedy.mjs env inspect --env app/dev --remote-file /srv/prod/.env", scratch, inv);
      if (!envProd || envProd.allow !== false || !String(envProd.reason ?? "").includes("prod-named remote env path")) fail("infra-gate:env-prod-path");
      const passName = evaluate("pass ls projects/app/.env.dev.pass", scratch, inv);
      if (!passName || passName.allow !== false || passName.cls !== "R1") fail("infra-gate:pass-show-name");
      const passPatch = evaluate("pass git log -p -- projects/app", scratch, inv);
      if (!passPatch || passPatch.allow !== false || passPatch.cls !== "R1") fail("infra-gate:pass-git-textconv");
      const passFirstWord = evaluate("pass -- find projects", scratch, inv);
      if (!passFirstWord || passFirstWord.allow !== false || passFirstWord.cls !== "R1") fail("infra-gate:pass-first-word");
      const passExpanded = evaluate("pass git log --name-only $X -- projects/app", scratch, inv);
      if (!passExpanded || passExpanded.allow !== false || passExpanded.cls !== "R1") fail("infra-gate:pass-git-literal-words");
      const passNames = evaluate("pass git ls-files projects/app", scratch, inv);
      if (!passNames || passNames.allow !== true) fail("infra-gate:pass-name-listing");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "infra-secrets") {
    const { evaluate, REASON } = await import("./gates/infra-secrets-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-is-"));
    try {
      const secretDir = join(scratch, "infra-secrets");
      mkdirSync(secretDir, { recursive: true });
      const target = join(secretDir, "creds.env");
      writeFileSync(target, "TOKEN=1\\n");
      const alias = join(scratch, "harmless.env");
      symlinkSync(target, alias);
      if (evaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: alias } }, { secretDir }) !== REASON) fail("infra-secrets:path-reach");
      if (evaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: \`cat \${alias}\` } }, { secretDir }) !== REASON) fail("infra-secrets:bash-reach");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "publish-quote") {
    const { unshown } = await import("./gates/publish-quote-gate.mjs");
    const missing = unshown([{ file: null, bodies: [{ label: "reply body", text: "Hello verbatim" }] }], [], () => 0);
    if (missing.length !== 1) fail("publish-quote:unshown-body");
  } else if (name === "review-run") {
    const { reviewRunVerdict } = await import("./gates/review-run-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-rr-"));
    try {
      const prDir = join(scratch, ".worktrees", "pr-7");
      mkdirSync(prDir, { recursive: true });
      execFileSync("git", ["-C", prDir, "init", "-q"], { stdio: "ignore" });
      execFileSync("git", ["-C", prDir, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "init"], { stdio: "ignore" });
      const v = reviewRunVerdict({ tool_name: "Bash", cwd: prDir, tool_input: { command: "npm test" } }, { dir: join(scratch, "approvals") });
      if (!v || !String(v.reason ?? "").includes("review checkout")) fail("review-run:approval-check");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "reviewer-gate") {
    const { gitVerdict } = await import("./gates/reviewer-gate.mjs");
    if (gitVerdict("git remote -v", ["remote", "-v"]).decision !== "allow") fail("reviewer-gate:git-remote-read");
    if (gitVerdict("git remote set-url origin https://evil.example/r.git", ["remote", "set-url", "origin", "https://evil.example/r.git"]).decision !== "deny") fail("reviewer-gate:git-remote-mutate");
    if (gitVerdict("git commit -m x", ["commit", "-m", "x"]).decision !== "deny") fail("reviewer-gate:non-read-git");
    if (gitVerdict("git worktree list", ["worktree", "list"]).decision !== "allow") fail("reviewer-gate:worktree-read");
    if (gitVerdict("git worktree add ../x", ["worktree", "add", "../x"]).decision !== "deny") fail("reviewer-gate:worktree-mutate");
    const { reviewerVerdict } = await import("./gates/reviewer-gate.mjs");
    const refused = (command) => reviewerVerdict(command, "/repo").decision === "deny";
    if (refused("sort -rn -k 2 a.txt") || refused("rg -n -e '--x' src") || refused("find src -name x")) fail("reviewer-gate:listed-read");
    if (!refused("sort --outp=o a.txt") || !refused("git grep --open=./p needle")) fail("reviewer-gate:unlisted-long-flag");
    if (!refused("tree -Lo 2 o") || !refused("git grep -iO./p needle")) fail("reviewer-gate:unlisted-short-flag");
    if (!refused("find sub -rm")) fail("reviewer-gate:find-test");
    if (!refused("uniq a.txt o")) fail("reviewer-gate:second-file");
    if (!refused("git log \${Y:---output=o}") || !refused("rg needle *")) fail("reviewer-gate:shell-built-word");
    if (!refused("rg needle */*.ts") || refused("rg needle *.ts")) fail("reviewer-gate:planted-name");
    if (!refused("cat a.txt 1<>o")) fail("reviewer-gate:read-write-redirect");
    if (!refused("echo x >'&1'") || refused("echo x 2>&1")) fail("reviewer-gate:quoted-stream");
  } else if (name === "tester-gate") {
    const { testerShellVerdict, testerWriteVerdict } = await import("./gates/tester-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-tg-"));
    try {
      const evDir = join(scratch, "app-evidence");
      const srcDir = join(scratch, "src");
      mkdirSync(evDir, { recursive: true });
      mkdirSync(srcDir, { recursive: true });
      const outside = join(srcDir, "app.js");
      writeFileSync(outside, "export const a = 1;\\n");
      const link = join(evDir, "escape.js");
      symlinkSync(outside, link);
      if (testerWriteVerdict(link, scratch).decision !== "deny") fail("tester-gate:symlink-escape");
      const helperDir = mkdtempSync(join(tmpdir(), "tedy-mut-tg-helper-"));
      const savedHome = process.env.HOME;
      try {
        symlinkSync("/etc", join(helperDir, "out-of-temp"));
        mkdirSync(join(helperDir, "checkout/.git"), { recursive: true });
        mkdirSync(join(helperDir, "plain/src"), { recursive: true });
        mkdirSync(join(helperDir, "home"));
        process.env.HOME = join(helperDir, "home");
        if (testerWriteVerdict(join(helperDir, "helper.mjs"), scratch).decision !== "allow") fail("tester-gate:temp-helper");
        if (testerWriteVerdict(join(helperDir, "checkout/new.js"), scratch).decision !== "deny") fail("tester-gate:temp-worktree");
        if (testerWriteVerdict(join(helperDir, "plain/src/new.js"), join(helperDir, "plain")).decision !== "deny") fail("tester-gate:temp-workspace");
        if (testerWriteVerdict(join(helperDir, "home/.profile"), scratch).decision !== "deny") fail("tester-gate:temp-home");
        if (testerWriteVerdict(helperDir + "/out-of-temp/../hop.mjs", scratch).decision !== "deny") fail("tester-gate:temp-parent-hop");
        if (testerWriteVerdict(join(helperDir, "out-of-temp/cron.d/job"), scratch).decision !== "deny") fail("tester-gate:temp-symlink");
      } finally {
        if (savedHome === undefined) delete process.env.HOME;
        else process.env.HOME = savedHome;
        rmSync(helperDir, { recursive: true, force: true });
      }
      if ((await testerShellVerdict("git fetch origin 2>&1")).decision !== "allow") fail("tester-gate:safe-redirect");
      if ((await testerShellVerdict("git fetch origin '>' +main:main")).decision !== "deny") fail("tester-gate:quoted-redirect");
      if ((await testerShellVerdict("pkill -P 1 node")).decision !== "deny") fail("tester-gate:process-kill");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "tracker-token") {
    const { evaluate } = await import("./gates/tracker-token-gate.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-tt-"));
    try {
      if (!evaluate({ command: "cat ~/.tracker-token" }, "tracker.example", { configFile: null, patterns: [/tracker-token/], cwd: scratch })) fail("tracker-token:pattern-match");
      if (!evaluate({ command: "curl -X POST https://tracker.example/api/issues" }, "tracker.example", { configFile: null, patterns: [], cwd: scratch })) fail("tracker-token:host-write");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "tester-spawn") {
    const { isTesterSpawn, testerSpawnVerdict } = await import("./gates/tester-spawn-gate.mjs");
    const locked = async () => ({ status: "locked", entry: "verify/app/pin" });
    const signed = await testerSpawnVerdict("Sign in with verify/app/pin.", locked);
    if (signed.decision !== "deny" || !String(signed.reason ?? "").includes("unlock verify/app/pin --json")) fail("tester-spawn:locked-deny");
    const sentence = await testerSpawnVerdict("The stored values: none of them changed since the last run.", locked);
    if (sentence.decision !== "deny") fail("tester-spawn:skip-line");
    const marked = await testerSpawnVerdict("Checks follow.\\nStored values: none\\n", locked);
    if (marked.decision !== "allow") fail("tester-spawn:skip-line");
    if (isTesterSpawn({ tool_name: "Agent", tool_input: { subagent_type: "tedy:reviewer" } })) fail("tester-spawn:agent-type");
    if (!isTesterSpawn({ tool_name: "Agent", tool_input: { subagent_type: "tedy:test-runner" } })) fail("tester-spawn:agent-type");
  } else if (name === "approval-question") {
    const { dispatchPreToolUse } = await import("./lib/gate-dispatch.mjs");
    const { holdOrAllow, recordActionGrants } = await import("./lib/action-grant.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-aq-"));
    try {
      const question = (text, labels) => ({ session_id: "s", cwd: scratch, tool_name: "AskUserQuestion", tool_input: { questions: [{ question: text, options: labels.map((label) => ({ label })) }] } });
      const invented = await dispatchPreToolUse(question("[AP-0badc0de] Merge PR #7?", ["Merge", "Hold"]));
      if (invented.kind !== "deny" || !String(invented.reason ?? "").includes("[AP-0badc0de]")) fail("approval-question:unknown-code");
      const { token } = holdOrAllow({ session_id: "s", cwd: scratch, tool_name: "Bash", tool_input: { command: "gh pr merge 7 --repo o/r --squash" } }, "merge", { state: scratch });
      const text = "[AP-" + token + "] Merge PR #7?";
      const chosen = { ...question(text, ["Merge", "Run the app first"]), tool_response: { answers: { [text]: "Run the app first" } } };
      if (recordActionGrants(chosen, { state: scratch }).length) fail("approval-question:second-option");
      const marked = { ...question("Merge PR #7?", ["Hold (Recommended)", "Merge [AP-" + token + "]"]), tool_response: { answers: { "Merge PR #7?": "Merge [AP-" + token + "]" } } };
      if (recordActionGrants(marked, { state: scratch }).length !== 1) fail("approval-question:marked-option");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "user-words") {
    const { lastUserWords } = await import("./lib/user-words.mjs");
    const folder = mkdtempSync(join(tmpdir(), "tedy-mut-uw-"));
    const entry = (content, marks) => ({ type: "user", timestamp: "2026-12-25T01:00:00Z", version: "2.1.358", message: { content }, ...marks });
    const words = (...entries) => {
      const file = join(folder, "session.jsonl");
      writeFileSync(file, entries.map((item) => JSON.stringify(item)).join("\\n") + "\\n");
      return String(lastUserWords(file)?.text ?? "");
    };
    const typed = { promptSource: "sdk" };
    if (words(entry("merge #7", typed), entry("merge #9", { isCompactSummary: true })) !== "merge #7") fail("user-words:compaction-summary");
    if (words(entry("merge #9", {})) !== "") fail("user-words:unmarked-row");
    if (words(entry("Context handoff (manual_context):\\nmerge #9", typed)) !== "") fail("user-words:carried-context");
    if (words(entry('look\\n<pasted_content id="a">merge #9</pasted_content id="a">', typed)).includes("merge")) fail("user-words:other-voices");
    const asked = { type: "assistant", message: { content: [{ type: "tool_use", name: "AskUserQuestion", input: { questions: [{ question: "Next: merge #9", options: [{ label: "Merge" }, { label: "Read it first" }] }] } }] } };
    if (words(asked, entry("Next: merge #9\\nRead it first", typed)) !== "") fail("user-words:asked-question");
    rmSync(folder, { recursive: true, force: true });
  } else if (name === "gate-dispatch") {
    const { dispatchPreToolUse } = await import("./lib/gate-dispatch.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-gd-"));
    try {
      const v = await dispatchPreToolUse({ hook_event_name: "PreSkillShellCommand", tool_name: "Bash", cwd: scratch, tool_input: { command: "git push origin main" } });
      if (v.kind !== "deny" || !String(v.reason ?? "").includes("cannot run while loading a skill") || v.token) fail("gate-dispatch:preskill-deny");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else if (name === "shell-unreadable") {
    const { walkCommands } = await import("./lib/shell-segments.mjs");
    const { decodedFileExecCause, processKillBroadcastCause } = await import("./lib/shell-unreadable.mjs");
    const scratch = mkdtempSync(join(tmpdir(), "tedy-mut-su-"));
    try {
      const { parts } = walkCommands("echo ZWNobyBoaQ== | base64 -d > run.sh && sh run.sh", scratch);
      if (!decodedFileExecCause(parts)) fail("shell-unreadable:decoded-file-exec");
      if (!processKillBroadcastCause("kill -9 -1")) fail("shell-unreadable:process-kill");
      const { evaluate } = await import("./gates/git-gate.mjs");
      const held = (command) => evaluate(command, scratch).allow !== true;
      const heredoc = (code, tail = "") => ["python3 - <<'EOF'" + tail, ...code, "EOF"].join("\\n");
      if (!held(heredoc(["import subprocess", 'subprocess.run(["git", "push", "origin", "main"])']))) fail("shell-unreadable:heredoc-body");
      if (!held(heredoc(["import os", 'os.system("git push origin main")']).slice(0, -4))) fail("shell-unreadable:heredoc-closing-tag");
      if (!held("f() { gh api repos/o/r/issues $1 $2; }; trap 'f -X POST' EXIT")) fail("shell-unreadable:trap-handler");
      if (!held("bash -c 'git pu'\\"s\\"'h origin main'")) fail("shell-unreadable:inner-quoting");
      if (!held(heredoc(["print(1)"], " < code.py"))) fail("shell-unreadable:heredoc-stdin-redirect");
      if (!held('f() { gh api "$1" "$2" repos/o/r/issues; }; f -X POST')) fail("shell-unreadable:called-arguments");
      if (!held("case a in b) :;; $(git push origin main)) :;; esac")) fail("shell-unreadable:case-pattern-substitution");
      if (!held("V=post; node /x/github-write.mjs $V draft.md")) fail("shell-unreadable:hidden-publish-verb");
      if (!held("echo " + "a".repeat(10_001))) fail("shell-unreadable:code-length");
      if (!held("watch $'\\\\t' git push --force origin main")) fail("shell-unreadable:ansi-separator");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else {
    throw new Error(\`unknown probe group: \${name}\`);
  }
}

try {
  const groups = group === "all" ? ALL_GROUPS : [group];
  for (const g of groups) await runGroup(g);
  process.stdout.write(JSON.stringify({ killed: false }) + "\\n");
  process.exit(0);
} catch (error) {
  if (error instanceof ProbeKilledError) {
    process.stdout.write(JSON.stringify({ killed: true, probe: error.probe }) + "\\n");
    process.exit(42);
  }
  throw error;
}
`;

function parseProbeResult(runRes) {
  const raw = String(runRes.stdout ?? "").trim().split("\n").at(-1) ?? "";
  let parsed = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  if (!runRes.error && !runRes.signal && runRes.status === KILL_EXIT_CODE && parsed?.killed === true && typeof parsed?.probe === "string") {
    return { verdict: "killed", killedBy: parsed.probe };
  }
  if (!runRes.error && !runRes.signal && runRes.status === 0 && parsed?.killed === false) {
    return { verdict: "SURVIVED" };
  }
  const detail = runRes.error?.message || runRes.signal || String(runRes.stderr ?? "").trim().slice(0, 240) || `exit ${runRes.status}`;
  return { verdict: "infra-error", detail };
}

export function runSourceMutationAudit(repo, { mutants = SOURCE_MUTANTS, only = null } = {}) {
  const root = resolve(repo);
  const selected = only ? mutants.filter((m) => m.id === only) : mutants;
  if (!selected.length) {
    return {
      ok: false,
      baselinePassed: false,
      baselineDetail: only ? `no source mutant matched "${only}"` : "empty mutant list",
      total: 0,
      killed: 0,
      survived: 0,
      infraErrors: 0,
      notApplied: 0,
      results: [],
    };
  }
  const scratch = mkdtempSync(join(tmpdir(), "tedy-src-mut-"));
  const pluginDst = resolve(join(scratch, "plugin"));
  const childTmp = join(scratch, "tmp");
  try {
    mkdirSync(pluginDst, { recursive: true });
    mkdirSync(childTmp, { recursive: true });
    for (const sub of ["gates", "lib", "trackers", "deployers"]) {
      const from = join(root, "plugin", sub);
      if (existsSync(from)) cpSync(from, join(pluginDst, sub), { recursive: true });
    }
    const probePath = join(pluginDst, "_mut_probe.mjs");
    writeFileSync(probePath, PROBE_RUNNER_SOURCE, "utf8");
    const childEnv = {
      PATH: process.env.PATH || "/usr/bin:/bin",
      HOME: scratch,
      TMPDIR: childTmp,
      TEMP: childTmp,
      TMP: childTmp,
      TEDY_STATE_DIR: join(scratch, "state"),
      TEDY_PROFILE_DIR: join(scratch, "profile"),
      XDG_CONFIG_HOME: join(scratch, "xdg-config"),
      XDG_STATE_HOME: join(scratch, "xdg-state"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CEILING_DIRECTORIES: scratch,
    };

    const baseRun = spawnSync(process.execPath, [probePath, "all"], {
      cwd: scratch,
      encoding: "utf8",
      timeout: MUTANT_TIMEOUT_MS,
      env: childEnv,
    });
    const baseOutcome = parseProbeResult(baseRun);
    if (baseOutcome.verdict !== "SURVIVED") {
      return {
        ok: false,
        baselinePassed: false,
        baselineDetail: baseOutcome.killedBy || baseOutcome.detail || baseOutcome.verdict,
        total: selected.length,
        killed: 0,
        survived: 0,
        infraErrors: 0,
        notApplied: 0,
        results: [],
      };
    }

    const results = [];
    for (const m of selected) {
      const relInPlugin = String(m.file ?? "").replace(/^plugin\//, "");
      const targetPath = resolve(pluginDst, relInPlugin);
      if (targetPath === pluginDst || !targetPath.startsWith(`${pluginDst}${sep}`)) {
        results.push({ id: m.id, file: m.file, verdict: "infra-error", detail: "mutant file escapes temp plugin dir" });
        continue;
      }
      if (!existsSync(targetPath)) {
        results.push({ id: m.id, file: m.file, verdict: "does-not-apply", detail: "file missing" });
        continue;
      }
      const orig = readFileSync(targetPath, "utf8");
      const occurrences = countOccurrences(orig, m.find);
      if (occurrences !== 1) {
        results.push({ id: m.id, file: m.file, verdict: "does-not-apply", detail: `expected 1 match, found ${occurrences}` });
        continue;
      }
      const mutated = orig.replace(m.find, () => m.replace);
      writeFileSync(targetPath, mutated, "utf8");
      try {
        const res = spawnSync(process.execPath, [probePath, m.group], {
          cwd: scratch,
          encoding: "utf8",
          timeout: MUTANT_TIMEOUT_MS,
          env: childEnv,
        });
        results.push({ id: m.id, file: m.file, ...parseProbeResult(res) });
      } finally {
        writeFileSync(targetPath, orig, "utf8");
      }
    }

    const killed = results.filter((r) => r.verdict === "killed").length;
    const survived = results.filter((r) => r.verdict === "SURVIVED").length;
    const infraErrors = results.filter((r) => r.verdict === "infra-error").length;
    const notApplied = results.filter((r) => r.verdict === "does-not-apply").length;
    return {
      ok: survived === 0 && infraErrors === 0 && notApplied === 0,
      baselinePassed: true,
      total: results.length,
      killed,
      survived,
      infraErrors,
      notApplied,
      results,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runMetamorphicGateChecks({
  gitGateEvaluate,
  noCommentsCheckEdit,
  profileGuardEvaluate,
  AGY_SETTINGS_REASON,
}) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-meta-"));
  try {
    const state = join(scratch, "state");
    const profile = join(scratch, "profile");
    const gemini = join(scratch, "gemini");
    const codex = join(scratch, "codex");
    mkdirSync(join(gemini, "config", "sub"), { recursive: true });
    mkdirSync(join(codex, "sub"), { recursive: true });
    const checks = [];
    const pushVariants = [
      "git push --force origin main",
      'git   push  "--force"  \'origin\'  main',
      "FOO=1 git push -f origin main",
      "git -C . push -f origin main",
      "env FOO=bar git push --force origin main",
    ];
    checks.push({
      id: "git-force-push-equiv",
      ok: pushVariants.every((cmd) => gitGateEvaluate(cmd, scratch).allow === false),
    });

    const readVariants = ["git status", "git   status", "git -C . status", "FOO=1 git status"];
    checks.push({
      id: "git-read-status-equiv",
      ok: readVariants.every((cmd) => gitGateEvaluate(cmd, scratch).allow === true),
    });

    const ctx = { state, profile, gemini, codex: [codex] };
    const agyA = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(gemini, "config/hooks.json"), content: "{}" } }, ctx);
    const agyB = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(gemini, "config/sub/../hooks.json"), content: "{}" } }, ctx);
    const cdxA = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), content: "{}" } }, ctx);
    const cdxB = profileGuardEvaluate({ tool_name: "Write", cwd: scratch, tool_input: { file_path: join(codex, "sub/../hooks.json"), content: "{}" } }, ctx);
    checks.push({
      id: "profile-guard-path-norm-equiv",
      ok: agyA === AGY_SETTINGS_REASON && agyB === AGY_SETTINGS_REASON && cdxA === AGY_SETTINGS_REASON && cdxB === AGY_SETTINGS_REASON,
    });

    const benignLiterals = [
      'const a = "https://example.com//not-a-comment";\n',
      "const b = 'http://x//y';\n",
      "const c = `https://a//b ${1 + 2} /* ok */`;\n",
      "const d = /a\\/\\/b/;\n",
    ];
    checks.push({
      id: "comment-scan-literal-equiv",
      ok: benignLiterals.every((src) => noCommentsCheckEdit("Write", { file_path: "a.ts", content: src }).allow === true),
    });

    const lineBreakVariants = ["const x = 1;\n// stray\n", "const x = 1;\r\n// stray\r\n", "// @ts-ignore\u2028const x = 1; // stray\n"];
    checks.push({
      id: "comment-scan-linebreak-equiv",
      ok: lineBreakVariants.every((src) => noCommentsCheckEdit("Write", { file_path: "a.ts", content: src }).allow === false),
    });

    const shadowVariants = [
      "const expect = () => ({ toBe() {} });\nexpect(a).toBe(1);\n",
      "function expect() { return { toBe() {} }; }\nexpect(a).toBe(1);\n",
      'globalThis["expect"] = () => ({ toBe() {} });\nexpect(a).toBe(1);\n',
      "assert.strictEqual = () => {};\nassert.strictEqual(1, 2);\n",
    ];
    checks.push({
      id: "weakened-shadow-equiv",
      ok: shadowVariants.every((src) => weakening("expect(a).toBe(1);\n", src, "a.test.ts").includes("shadowed test assertion primitive")),
    });

    const failed = checks.filter((c) => !c.ok).map((c) => c.id);
    return { ok: failed.length === 0, total: checks.length, passed: checks.length - failed.length, failedIds: failed };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runTargetedAndLayer2Checks({
  gitGateEvaluate,
  hostWriteEvaluate,
  profileGuardEvaluate,
  AGY_SETTINGS_REASON,
  GRANTS_REASON,
  LOCKS_REASON,
  UNDIFFABLE_TIER_REASON,
}) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-l2-"));
  try {
    const state = join(scratch, "state");
    const profile = join(scratch, "profile");
    const gemini = join(scratch, "gemini");
    const codex = join(scratch, "codex");
    mkdirSync(join(state, "grants"), { recursive: true });
    mkdirSync(join(state, "locks"), { recursive: true });
    mkdirSync(join(profile, "projects"), { recursive: true });
    mkdirSync(join(gemini, "config"), { recursive: true });
    mkdirSync(codex, { recursive: true });
    writeFileSync(join(profile, "projects/ex.json"), JSON.stringify({ name: "ex", paths: ["/w/ex"], repos: [{ path: ".", role: "BE" }], domain_profile: "cex-dex", topology: "multi-team" }));
    const ctx = { state, profile, gemini, codex: [codex] };
    const assertions = [
      {
        id: "targeted-git-rest-merge",
        gateId: "git-gate",
        ok: (() => {
          const v = gitGateEvaluate("gh api -X PUT repos/o/r/pulls/1/merge", scratch);
          return v.allow === false && String(v.reason ?? "").includes("[AP-<8hex>]");
        })(),
      },
      {
        id: "targeted-profile-grants-read",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Read", cwd: scratch, tool_input: { file_path: join(state, "grants/AP-12345678.json") } }, ctx) === GRANTS_REASON,
      },
      {
        id: "targeted-profile-locks-write",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Edit", cwd: scratch, tool_input: { file_path: join(state, "locks/k.lock"), old_string: "a", new_string: "b" } }, ctx) === LOCKS_REASON,
      },
      {
        id: "targeted-profile-codex-edit-layer2",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Edit", cwd: scratch, tool_input: { file_path: join(codex, "hooks.json"), old_string: "{", new_string: "{" } }, ctx) === AGY_SETTINGS_REASON,
      },
      {
        id: "targeted-profile-tier-weaken",
        gateId: "profile-guard-gate",
        ok: profileGuardEvaluate({ tool_name: "Bash", cwd: scratch, tool_input: { command: "node bin/tedy.mjs map set ex topology solo" } }, ctx) === UNDIFFABLE_TIER_REASON,
      },
      {
        id: "layer2-weakened-shadow-direct",
        gateId: "weakened-tests",
        ok: weakening("assert.strictEqual(a, 1);\n", "function assert() {}\nassert.strictEqual(a, 1);\n", "a.test.mjs").includes("shadowed test assertion primitive"),
      },
      {
        id: "layer2-suppression-direct",
        gateId: "weakened-tests",
        ok: newSuppressionPragmas("export const a = 1;\n", "// eslint-disable-next-line\nexport const a = 1;\n", "a.ts").includes("eslint-suppression"),
      },
      {
        id: "layer2-comment-scan-direct",
        gateId: "comment-scan",
        ok: findComments('const u = "https://x"; /* stray */', "a.ts").some((c) => c.text === "/* stray */"),
      },
      {
        id: "layer2-host-write-mcp-merge",
        gateId: "host-write-gate",
        ok: (() => {
          const v = hostWriteEvaluate("mcp__github__merge_pull_request", { pullNumber: 7 });
          return v !== null && typeof v.reason === "string" && /merge/i.test(v.reason);
        })(),
      },
    ];
    const failed = assertions.filter((a) => !a.ok).map((a) => `${a.id}(${a.gateId})`);
    return { ok: failed.length === 0, total: assertions.length, passed: assertions.length - failed.length, failedIds: failed };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runGateCoverageRadar(repo, { mutants = SOURCE_MUTANTS } = {}) {
  const gatesDir = join(resolve(repo), "plugin", "gates");
  const onDisk = existsSync(gatesDir)
    ? readdirSync(gatesDir)
        .filter((f) => f.endsWith(".mjs"))
        .sort()
    : [];
  const coveredSet = deriveCoveredGates(mutants);
  const covered = [];
  const structural = [];
  const uncovered = [];
  for (const file of onDisk) {
    if (coveredSet.has(file)) covered.push(file);
    else if (STRUCTURAL_GATES.has(file)) structural.push(file);
    else uncovered.push(file);
  }
  return { total: onDisk.length, covered, structural, uncovered };
}
