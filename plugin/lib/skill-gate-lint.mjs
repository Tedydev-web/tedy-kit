import { isDraft, stashVerdict, withoutRepoFlags } from "./cli-flags.mjs";
import { commandTokens, gitOptions, unreadableCause } from "./shell-unreadable.mjs";
import { protectedExample } from "./profile-guard-code.mjs";
import { reviewerExampleVerdict } from "../gates/reviewer-gate.mjs";
import { walkCommands } from "./shell-segments.mjs";

const negative = /\b(?:never|avoid|forbidden|refuse[ds]?|refusal|denies|denied|blocked|do not|don't|cannot|instead of|rejects?|disallowed|not allowed|there is no)\b/i;
const allowed = /\b(?:allowed|allow(?:ed)?[- ]?list|permitted|safe to run|without approval)\b/i;
const executable = /^(?:git|gh|node|bash|sh|python3?|eval|cat|curl|sed|tee|rm|cp|mv|echo|printf|rg|find|npm|pnpm)\s/;
const materialize = cmd => cmd.replace(/<plugin>|\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT/g, "/plugin")
  .replace(/<worktree>/g, "/worktree").replace(/<[a-zA-Z][\w.,' -]*>/g, "sample").replace("N,Mp", "1,2p");

function conflict(command, reviewer, claim) {
  if (protectedExample(command)) return "profile-guard-gate";
  if (reviewer && reviewerExampleVerdict(command).decision === "deny") return "reviewer-gate";
  const { parts, tooDeep, unclosed } = walkCommands(command, "/worktree");
  if (tooDeep || unclosed) return "git-gate";
  for (const { text, piped, comment } of parts) {
    if (comment) continue;
    if (unreadableCause(text, piped)) return "git-gate";
    const [program, ...words] = commandTokens(text);
    if (program === "git") {
      const { index } = gitOptions(words, "/worktree");
      const action = words[index] === "stash" ? stashVerdict(words.slice(index + 1)) : null;
      if (action?.rewrite || (claim && action?.ask)) return "git-gate";
    }
    if (program === "gh") {
      const [sub, ...args] = withoutRepoFlags(words);
      if (sub !== "pr" || ["-h", "--help"].includes(args[1])) continue;
      if (["create", "new"].includes(args[0]) && !isDraft(args)) return "git-gate";
      if (claim && ["merge", "ready", "edit", "close"].includes(args[0])) return "git-gate";
    }
    if (claim && /(?:\.claude\/settings(?:\.local)?\.json|\.config\/tedy\/(?:rules\.md|config\.json))/.test(text) && /(?:^|\s)(?:rm|mv|cp|tee|unlink)\s|>/.test(text)) return "profile-guard-gate";
  }
}

export function lintSkillGates(docs) {
  const errors = [];
  let checked = 0;
  let skipped = 0;
  for (const { file, text } of docs) {
    let fence = "";
    let context = "";
    let previous = "";
    let continuation = "";
    const inspect = (raw, line, prose) => {
      const cmd = raw.trim().replace(/^\$\s+/, "");
      if (!cmd || cmd.startsWith("#")) return;
      if (negative.test(prose) || /\.\.\.|…|[a-z]\|[a-z]/i.test(cmd)) {
        skipped++;
        return;
      }
      checked++;
      const claim = allowed.test(prose);
      const gate = conflict(materialize(cmd), /\/agents\/reviewer\.md$/.test(file) || /\breviewer\b/i.test(prose), claim);
      if (gate) errors.push(file + ":" + line + ": " + (claim ? "W112 allow claim" : "W110 example") + " conflicts with " + gate);
    };
    text.split(/\r?\n/).forEach((line, i) => {
      const mark = line.match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
      if (mark && (!fence || mark[1] === fence)) {
        fence = fence ? "" : mark[1];
        context = /^(?:bash|sh|shell|zsh|console)$/i.test(mark[2]) ? previous.includes("`") ? "" : previous : null;
        previous = continuation = "";
      } else if (fence) {
        if (context === null) return;
        if (/\\\s*$/.test(line)) continuation += line.replace(/\\\s*$/, " ");
        else {
          inspect(continuation + line, i + 1, context);
          continuation = "";
        }
      } else {
        if (/^\s*(?:allowed-tools:|-\s*Bash\()/.test(line)) {
          for (const match of line.matchAll(/Bash\(([^()]+)\)/g)) inspect(match[1].replace(/:\*$/, ""), i + 1, "allowed");
        }
        for (const m of line.matchAll(/`([^`]+)`/g)) {
          const suffix = line.slice(m.index + m[0].length);
          if (/^ (?:is refused|in a repository|is denied|is blocked)\b/.test(suffix)) continue;
          if (executable.test(m[1])) inspect(m[1], i + 1, line.slice(0, m.index).split(/[.;]\s+/).at(-1));
        }
        if (line.trim()) previous = line;
      }
    });
  }
  return { errors, checked, skipped };
}
