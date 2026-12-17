import { flowOf } from "./status-flow.mjs";
import { DEPLOY_SCHEMA } from "./deploy-schema.mjs";
import { list, mapOf, object, string } from "./schema-builders.mjs";

const language = (meaning, extra = {}) => string(meaning, { values: ["vi", "en"], ...extra });
const statuses = (meaning) => ({ type: "statuses", meaning });

const FLOW_STEP = object(
  {
    start: string("status when work on the item begins"),
    review: string("status while a PR into the integration branch is open"),
    merged: statuses("status, or ordered list of statuses, once every linked PR merged"),
    revert: string("status after a merged PR is reverted"),
    by_role: mapOf(object({ merged: statuses("merged status for an author with this tracker role"), assign: string("`author` hands the item back to its author") }, "override for one author role"), "overrides keyed by the author's tracker role"),
  },
  "status per event for one work item type",
);

export const MAP_VERSION = 1;
const MIGRATIONS = {};

export const MAP_SCHEMA = object({
  $schema: string("the JSON Schema editors check the map against: ./project-map.schema.json"),
  version: { type: "number", meaning: "map format version; unset means 1" },
  name: string("same as the map's file name without .json", { required: true }),
  description: string("a note for people: what the map covers and what is out of scope"),
  paths: list(string("absolute workspace path, or ~ or ~/... for the home dir of the machine reading the map"), "workspace paths; a cwd under one of them uses this map, longest prefix first", { required: true }),
  repos: list(
    object(
      {
        path: string("path relative to paths[0], or absolute", { required: true }),
        role: string("FE, BE, contract, admin-FE, admin-BE, prototype, or any other word", { required: true }),
        branch: string("integration branch when it is not origin/HEAD"),
        readonly: { type: "boolean", meaning: "read and propose, never edit" },
      },
      "one repository of the project",
    ),
    "the project's repositories",
    { required: true },
  ),
  language: object(
    {
      pr_review: language("language of PR review comments", { required: true }),
      pr_body: language("language of the prose the agent writes into a PR body"),
      tracker: language("language of work item subjects and descriptions"),
      doc_figma: language("language of Doc and Figma comments"),
    },
    "languages per channel; unset inherits config.language.chat (fallback en)",
    { required: true },
  ),
  prd: object(
    {
      doc: string("Google Doc id of the PRD"),
      tabs: mapOf(object({ tab: string("Doc tab id"), title: string("tab title"), uc: string("use case prefix, such as UC_SW") }, "one epic's tab"), "PRD tabs keyed by two-digit epic; a map without them cites its PRD as PRD · <id> <locator>:"),
      files: list(string("spec file or folder relative to paths[0]"), "written spec in the repositories"),
      heading: string("regex a use case heading matches: one capture for the id, one for the title"),
      fields: list(string("section name"), "section names inside a use case"),
      locators: list(string("regex one label matches, such as \\bBR\\d+\\b"), "regexes for the PRD's own labels a comment may cite; a Doc or Figma comment citing more than 3 places is refused; unset: step n, BRn, AFn, EFn, Description, Precondition, Postcondition"),
    },
    "the written spec, or false when there is none",
    { falseAllowed: true },
  ),
  figma: object(
    {
      file: string("Figma file key"),
      nodes: mapOf(list(object({ node: string("node id"), label: string("name visible on screen") }, "one frame"), "frames of one epic"), "frames keyed by epic"),
    },
    "the design file, or false when there is none",
    { falseAllowed: true },
  ),
  demo: list(object({ url: string("demo page"), covers: string("what the page covers") }, "one demo page"), "PM demo pages used as a third reference"),
  verify_gotchas: list(string("one trap"), "traps the config does not reveal"),
  tracker: object(
    {
      type: string("a tracker pack registered in plugin/lib/tracker.mjs"),
      instance: string("tracker URL"),
      project: { type: ["number", "string"], meaning: "tracker project id" },
      repo: string("owner/name of the repository whose issues are the work items, for a tracker pack that keeps them in a repository"),
      rules: list(string("one rule"), "the project's own process rules that dev and pm follow"),
      split: object(
        {
          ui: string("regex a UI task's subject matches", { required: true }),
          wire: string("regex a wire task's subject matches, among the UI tasks", { required: true }),
        },
        "every new story's UI task needs a wire task and the reverse; task-lint warns only when this is set",
      ),
      subject_tag: string("regex a task or bug subject must match; task-lint warns otherwise", { fallback: "^\\[[^\\]]{1,12}\\]\\s" }),
      task_word_ceiling: { type: "number", meaning: "most words in a task description; task-lint blocks above it", fallback: 220 },
      story_word_ceiling: { type: "number", meaning: "most words in a user story description; task-lint blocks above it", fallback: 180 },
      epic_word_ceiling: { type: "number", meaning: "most words in an epic description; task-lint blocks above it", fallback: 300 },
      flow: mapOf(FLOW_STEP, "status flow keyed by work item type"),
      not_started: list(string("status"), "statuses a person sets before work starts"),
      on_hold: list(string("status"), "statuses that pause work; a work item moved into one loses its start and due dates"),
      merge_status: mapOf(string("status"), "legacy: status per type once its PR merged"),
      open_status: mapOf(string("status"), "legacy: status per type when its PR opens"),
      revert_status: mapOf(string("status"), "legacy: status per type after a revert"),
    },
    "the work item tracker, or false when the project tracks none",
    { falseAllowed: true },
  ),
  truth_overrides: list(string("one override with its date and source"), "sentences that change the default truth order"),
  domain_profile: string("engineering domain risk profile governing deterministic diff checks and role overlays", {
    values: ["web2", "fintech-ledger", "cex-dex", "security-critical"],
    fallback: "web2",
  }),
  topology: string("team organization governing migration, CODEOWNERS, and blast-radius checks", {
    values: ["solo", "feature-owner", "multi-team"],
    fallback: "feature-owner",
  }),
  team: mapOf(string("person"), "assignment split keyed by area"),
  open_questions: list(object({ q: string("the question"), tried: string("what was already searched") }, "one open question"), "what is unknown and what was tried"),
  glossary: mapOf(list(string("term to avoid"), "terms to avoid"), "preferred term keyed to the terms it replaces"),
  deploy: DEPLOY_SCHEMA,
  sessions: { type: "obsolete", meaning: "ignored; an older kit wrote it" },
  jobs: { type: "obsolete", meaning: "ignored; an older kit wrote it" },
});

const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "list" : typeof value);

export function check(schema, value, path, findings) {
  const fail = (detail) => findings.push({ status: "fail", path, detail });
  if (schema.type === "obsolete") return;
  if (value === false && schema.falseAllowed) return;
  if (schema.type === "statuses") {
    if (typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string"))) return;
    return fail(`is a ${kindOf(value)}; expected a status or a list of statuses`);
  }
  if (schema.type === "list" || schema.type === "map" || schema.type === "object") {
    const expected = schema.type === "list" ? "list" : "object";
    if (kindOf(value) !== expected) return fail(`is a ${kindOf(value)}; expected ${expected === "list" ? "a list" : "an object"}`);
    if (schema.type === "list") return value.forEach((item, index) => check(schema.items, item, `${path}[${index}]`, findings));
    if (schema.type === "map") return Object.entries(value).forEach(([key, item]) => check(schema.values, item, `${path}.${key}`, findings));
    for (const [key, item] of Object.entries(value)) {
      const child = path ? `${path}.${key}` : key;
      if (schema.keys[key]) check(schema.keys[key], item, child, findings);
      else findings.push({ status: "warn", path: child, detail: "unknown key, ignored by every script; a typo?" });
    }
    for (const [key, child] of Object.entries(schema.keys)) {
      if (child.required && !Object.hasOwn(value, key)) findings.push({ status: "fail", path: path ? `${path}.${key}` : key, detail: "is missing; it is required" });
    }
    return;
  }
  const types = [schema.type].flat();
  if (!types.includes(kindOf(value))) return fail(`is a ${kindOf(value)}; expected a ${types.join(" or a ")}`);
  if (schema.values && !schema.values.includes(value)) fail(`${JSON.stringify(value)} is not one of ${schema.values.join(", ")}`);
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`${JSON.stringify(value)} does not match ${schema.pattern}`);
}

export function versionCheck(map) {
  const version = map.version ?? 1;
  if (!Number.isInteger(version) || version < 1) return { check: "map version", status: "fail", detail: `${JSON.stringify(map.version)} is not a whole number from 1` };
  if (version > MAP_VERSION) return { check: "map version", status: "fail", detail: `${version} is newer than this kit's ${MAP_VERSION}; update the plugin` };
  const unset = map.version === undefined ? " (unset means 1)" : "";
  if (version === MAP_VERSION) return { check: "map version", status: "ok", detail: `${version}${unset}, the current version; no migration is pending` };
  const adds = Array.from({ length: MAP_VERSION - version }, (_, index) => MIGRATIONS[version + index + 1]).join("; ");
  return { check: "map version", status: "warn", detail: `${version}${unset}; this kit writes ${MAP_VERSION}, and a migration would add: ${adds}` };
}

const containerOf = (schema) => (schema.type === "list" ? { inner: schema.items, suffix: "[]" } : schema.type === "map" ? { inner: schema.values, suffix: ".<key>" } : null);

export function schemaEntries(schema = MAP_SCHEMA, path = "", concrete = true) {
  if (schema.type !== "object") return [];
  return Object.entries(schema.keys)
    .filter(([, child]) => child.type !== "obsolete")
    .flatMap(([key, child]) => {
      const at = path ? `${path}.${key}` : key;
      let inner = child;
      let suffix = at;
      let fixed = concrete;
      for (let next = containerOf(inner); next; next = containerOf(inner)) {
        inner = next.inner;
        suffix += next.suffix;
        fixed = false;
      }
      return [{ path: at, meaning: child.meaning, concrete, fallback: child.fallback }, ...schemaEntries(inner, suffix, fixed)];
    });
}

export function toJsonSchema(schema) {
  const about = schema.meaning ? { description: schema.meaning } : {};
  if (schema.type === "obsolete") return { ...about, deprecated: true };
  let body;
  if (schema.type === "statuses") body = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] };
  else if (schema.type === "list") body = { type: "array", items: toJsonSchema(schema.items) };
  else if (schema.type === "map") body = { type: "object", additionalProperties: toJsonSchema(schema.values) };
  else if (schema.type === "object") {
    const required = Object.keys(schema.keys).filter((key) => schema.keys[key].required);
    const properties = Object.fromEntries(Object.entries(schema.keys).map(([key, child]) => [key, toJsonSchema(child)]));
    body = { type: "object", properties, ...(required.length && { required }), additionalProperties: false };
  } else body = { type: schema.type, ...(schema.values && { enum: schema.values }), ...(schema.pattern && { pattern: schema.pattern }), ...(schema.fallback && { default: schema.fallback }) };
  return schema.falseAllowed ? { ...about, anyOf: [body, { const: false }] } : { ...about, ...body };
}

export const jsonSchema = () => ({ $schema: "https://json-schema.org/draft/2020-12/schema", title: "tedy-kit project map", ...toJsonSchema(MAP_SCHEMA) });

export function validateMap(map) {
  const findings = [];
  check(MAP_SCHEMA, map, "", findings);
  return findings;
}

const SETUP = "add it with /tedy:setup update (Tracker)";

export function degradedRoles(map) {
  const tracker = map.tracker;
  if (!tracker || typeof tracker !== "object" || !tracker.type) return [];
  const gaps = [];
  if (!Object.keys(flowOf(tracker)).length) gaps.push({ role: "status moves", ready: false, detail: `no tracker.flow, so op-status and merged-sweep skip every work item until the first status move for a type asks its flow; or ${SETUP} now` });
  else if (!tracker.not_started?.length) gaps.push({ role: "status moves", ready: "gaps", detail: `no tracker.not_started, so a work item still in its tracker's first status never moves when work starts; ${SETUP}` });
  if (!map.team || !Object.keys(map.team).length) gaps.push({ role: "pm", ready: "gaps", detail: "no team, so every new task's assignee is asked or taken from git history; add it with /tedy:setup update (People and language)" });
  return gaps;
}
