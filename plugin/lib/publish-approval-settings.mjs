import { chmodSync, copyFileSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { STATE_DIR } from "./state-dir.mjs";
import { TRACKERS, trackerWriters } from "./tracker.mjs";

export const CLAUDE_SETTINGS = process.env.TEDY_CLAUDE_SETTINGS ?? join(homedir(), ".claude", "settings.json");

export function publishTables(registry = TRACKERS) {
  const verbs = (pick) => Object.fromEntries(trackerWriters(registry).filter((adapter) => pick(adapter).length).map((adapter) => [adapter.cli, Object.freeze([...pick(adapter)])]));
  const write = Object.freeze({
    "github-write.mjs": Object.freeze(["post", "reply", "edit", "minimize", "resolve", "unresolve", "pr-body"]),
    ...verbs((adapter) => adapter.writeVerbs),
    "figma-comments.mjs": Object.freeze(["post", "reply", "delete"]),
    "gdoc-comments.mjs": Object.freeze(["reply", "anchor", "edit", "delete"]),
  });
  const apply = Object.freeze({
    ...verbs((adapter) => adapter.applyVerbs),
    "doc-comment-file.mjs": Object.freeze(["post"]),
  });
  const rules = (table, suffix) => (script) => (table[script] ?? []).map((verb) => `Bash(*${script}*${verb}*${suffix})`);
  const writeRules = rules(write, "");
  const applyRules = rules(apply, "--apply*");
  const legacyPublishAsk = Object.freeze([
    ...writeRules("github-write.mjs"),
    ...trackerWriters(registry).flatMap((adapter) => [...writeRules(adapter.cli), ...applyRules(adapter.cli)]),
    ...writeRules("figma-comments.mjs"),
    ...writeRules("gdoc-comments.mjs"),
    ...applyRules("doc-comment-file.mjs"),
    "Bash(*publish-batch.mjs*--shows*)",
  ]);
  return { write, apply, ask: Object.freeze([]), legacyPublishAsk };
}

const TABLES = publishTables();
export const KIT_PUBLISH_WRITE_VERBS = TABLES.write;
export const KIT_PUBLISH_APPLY_VERBS = TABLES.apply;
export const KIT_PUBLISH_ASK_RULES = TABLES.ask;
export const KIT_INFRA_ASK_RULES = Object.freeze([]);

export const RETIRED_ASK_RULES = Object.freeze([
  "Bash(*publish-batch.mjs*)",
  ...TABLES.legacyPublishAsk,
  "Bash(*infra-run.mjs* run *)",
  "Bash(*infra-run.mjs* read *)",
]);

export const grantDenyRules = (state = STATE_DIR) => {
  const dir = resolve(state, "grants");
  return [`Read(/${dir}/**)`, `Edit(/${dir}/**)`, `Write(/${dir}/**)`];
};

export const retiredDenyRules = (state = STATE_DIR) => [`Edit(/${resolve(state, "approvals")}/**)`];

export function readSettings(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"), (key, value, context) => (typeof value === "number" ? JSON.rawJSON(context.source) : value));
  } catch (error) {
    throw new Error(`${file}: not readable as JSON (${error.code ?? error.name})`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error(`${file}: must be a JSON object`);
  const ask = data.permissions?.ask ?? [];
  const deny = data.permissions?.deny ?? [];
  if (!Array.isArray(ask)) throw new Error(`${file}: permissions.ask must be an array`);
  if (!Array.isArray(deny)) throw new Error(`${file}: permissions.deny must be an array`);
  return { data, ask, deny };
}

export function plannedPermissions({ ask, deny }, state = STATE_DIR) {
  const retired = retiredDenyRules(state);
  const requiredDeny = grantDenyRules(state);
  const keptAsk = ask.filter((rule) => !RETIRED_ASK_RULES.includes(rule));
  const keptDeny = deny.filter((rule) => !retired.includes(rule));
  return {
    ask: keptAsk,
    deny: [...keptDeny, ...requiredDeny.filter((rule) => !keptDeny.includes(rule))],
  };
}

const sameRules = (a, b) => a.length === b.length && a.every((rule, index) => rule === b[index]);

export const unchanged = (current, next) => sameRules(current.ask, next.ask) && sameRules(current.deny, next.deny);

export function writePermissions(file, { data, ask, deny }, next) {
  const had = data.permissions ?? {};
  const permissions = { ...had, ask: next.ask, deny: next.deny };
  if (!next.ask.length && (ask.length || !("ask" in had))) delete permissions.ask;
  if (!next.deny.length && (deny.length || !("deny" in had))) delete permissions.deny;
  const target = realpathSync(file);
  const mode = statSync(target).mode & 0o777;
  const backup = `${target}.tedy-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  copyFileSync(target, backup);
  chmodSync(backup, mode);
  const temporary = `${target}.tedy-write-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify({ ...data, permissions }, null, 2)}\n`, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, target);
  const retiredAsk = ask.filter((rule) => RETIRED_ASK_RULES.includes(rule)).length;
  const retiredDeny = deny.filter((rule) => !next.deny.includes(rule)).length;
  const addedDeny = next.deny.filter((rule) => !deny.includes(rule)).length;
  return { backup, removed: retiredAsk + retiredDeny, added: addedDeny };
}
