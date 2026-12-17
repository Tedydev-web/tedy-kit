import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chatLanguage, labels } from "./labels.mjs";
import { resolveMap } from "./project-map.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { secretShaped } from "./public-scan.mjs";
import { findUnsafeUnicode } from "./unicode-safety.mjs";
import { findBareFigmaNodeIds } from "./draft-prose-lint.mjs";

const REQUIRED = {
  epic: [["outcome"], ["context"], ["acceptance criteria"], ["definition of done"]],
  "user story": [["user story"], ["acceptance criteria"]],
  task: [["goal"], ["checklist"], ["ac", "acceptance criteria"]],
  bug: [["ac", "acceptance criteria"]],
};
const CHECKBOX_REQUIRED = new Set(["acceptance criteria", "checklist", "ac"]);
const AUTHORED_TYPES = new Set(["epic", "user story", "task"]);
const WORD_CEILING = { task: 220, "user story": 180, epic: 300 };
const CHECKBOX = /^\s*[-*]\s*\[[ xX]\]/gm;
const CHECKBOX_LINE = /^\s*[-*]\s*\[[ xX]\]/;
const PATHY = /\b[\w.-]+\/[\w./-]+\.[A-Za-z][A-Za-z0-9]{0,3}\b|\b\w+\.(?:ts|tsx|js|py|json|yaml)(?::\d+)?\b/g;
const PLACEHOLDER = /\b(TODO|TBD|TBC|FIXME)\b|\?\?\?/i;
const VN_CHAR = /[Ạ-ỹÀ-ÃÈ-ÊÌÍÒ-ÕÙÚÝà-ãè-êìíò-õùúýĂăĐđĨĩŨũƠơƯư]/;
const COMPONENT_TAG = /^\[[^\]]{1,12}\]\s/;
const EPIC_ROLE_TAG = /^\[(?:BE|FE|QA|API|DB|INFRA|DEVOPS|MOBILE|UI|ADMIN-FE)\]\s/i;
const HEADING = /^#{2,4}\s*(.+?)\s*$/gm;
const CODE_SPAN = /`[^`]+`/g;
const LINK_TARGET = /\]\([^)\s]+\)/g;
const BARE_URL = /https?:\/\/\S+/g;
const DRAFT_SLUG_RE = /(?<![/\w-])(?:task|story|epic|bug)-(?:fe|be|ui|wire|admin|mobile|api|qa)-[a-z0-9]+(?:-[a-z0-9]+)*/gi;
const BACKEND_CLOSING_RE = /^\s*[-*]\s*\[[ xX]\]\s*(?:raised\s+with|report\s+the\s+gaps\s+below\s+to)\s+the\s+backend\s+team\.?\s*$/im;
const WORD = /[\p{L}\p{M}\p{N}_]+/gu;
const PARAM_SEGMENT_WORDS = 6;
const LINE_WORD_CEILING = 30;
const OVERSIZE_HOURS = 16;
const LEAF_TYPES = new Set(["task", "bug", "user story"]);
const BLOCKING_LINE = /^\s*[-*]\s*Blocking:/i;
const TRIED = /\bTried:/i;
const QUOTED = /"[^"]*"|“[^”]*”|\{[^}]*\}/g;
const VAGUE_AC_RE = /\b(?:seamlessly|seamless|gracefully|appropriately|intuitively|intuitive|user-friendly|as\s+needed|etc\.)\b/i;
const IMPL_LEAK_RE = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[A-Za-z0-9_/:.-]+|\bSELECT\s+.+\s+FROM\b|\bALTER\s+TABLE\b|\b[a-z]+[A-Z]\w*\(\)/;

const readable = (text) => text.replace(LINK_TARGET, "]").replace(BARE_URL, " ");
const prose = (text) => readable(text.replace(CODE_SPAN, " "));
export const countWords = (description) =>
  (readable(description.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n").replace(CHECKBOX, " ")).match(WORD) ?? []).length;

function vietnameseProse(text) {
  const words = prose(text).replace(/"[^"]*"|“[^”]*”|\[[^\]]*\]/g, " ").split(/\s+/);
  return words.filter((word) => VN_CHAR.test(word) && !/^\p{Lu}/u.test(word.replace(/^[^\p{L}]+/u, "")));
}

function proseWords(line) {
  let text = prose(line).replace(CHECKBOX_LINE, "");
  if ((text.match(/·/g) ?? []).length >= 2) {
    text = text.split("·").map((segment) => (segment.trim().split(/\s+/).length > PARAM_SEGMENT_WORDS ? segment : "x")).join(" ");
  }
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function sections(description) {
  const matches = [...description.matchAll(HEADING)];
  const found = new Map();
  matches.forEach((match, index) => {
    const name = match[1].replace(/[^\p{L}\p{N}_ /&+-]+/gu, "").trim().toLowerCase();
    const end = index + 1 < matches.length ? matches[index + 1].index : description.length;
    found.set(name, description.slice(match.index + match[0].length, end));
  });
  return found;
}

function findSection(found, alternatives) {
  for (const [name, body] of found) if (alternatives.some((alt) => name === alt || name.startsWith(alt))) return body;
  return null;
}

const checkboxes = (body) => (body.match(CHECKBOX) ?? []).length;
const kindOf = (draft) => String(draft.type ?? "").trim().toLowerCase();
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const blockingQuestions = (description) => (findSection(sections(description), ["open questions"]) ?? "").split("\n").filter((line) => BLOCKING_LINE.test(line));

export const trackerLanguage = (map) => map?.language?.tracker ?? "en";

function mapRegExp(key, source) {
  try {
    return new RegExp(source);
  } catch (error) {
    throw new Error(`tracker.${key} ${JSON.stringify(source)} is not a valid regular expression: ${error.message}`);
  }
}

export function trackerRules(map) {
  const tracker = map?.tracker || {};
  const { split, subject_tag: subjectTag } = tracker;
  if (split && !(split.ui && split.wire)) throw new Error("tracker.split needs both split.ui and split.wire, as regular expressions");
  const ceiling = (key, fallback) => {
    const value = tracker[key] === undefined ? fallback : tracker[key];
    if (!Number.isInteger(value) || value < 1) throw new Error(`tracker.${key} must be a whole number from 1, got ${JSON.stringify(value)}`);
    return value;
  };
  return {
    language: trackerLanguage(map),
    subjectTag: subjectTag === undefined ? COMPONENT_TAG : mapRegExp("subject_tag", subjectTag),
    taskWordCeiling: ceiling("task_word_ceiling", WORD_CEILING.task),
    storyWordCeiling: ceiling("story_word_ceiling", WORD_CEILING["user story"]),
    epicWordCeiling: ceiling("epic_word_ceiling", WORD_CEILING.epic),
    split: split ? { ui: mapRegExp("split.ui", split.ui), wire: mapRegExp("split.wire", split.wire) } : null,
  };
}

export function lintWorkPackage({ type, subject = "", description = "", estimate, fields }, { language = "en", subjectTag = COMPONENT_TAG, taskWordCeiling = WORD_CEILING.task, storyWordCeiling = WORD_CEILING["user story"], epicWordCeiling = WORD_CEILING.epic } = {}) {
  const kind = String(type ?? "").trim().toLowerCase();
  const findings = [];
  const block = (rule, message) => findings.push({ severity: "BLOCK", rule, message });
  const warn = (rule, message) => findings.push({ severity: "WARN", rule, message });
  const fieldValues = fields && typeof fields === "object" ? Object.values(fields).filter((v) => typeof v === "string").join("\n") : "";
  const combinedText = `${subject}\n${description}\n${fieldValues}`;
  if (combinedText.split("\n").some(secretShaped)) block("credential", "credential-shaped text in the subject or description; remove it");
  if (findUnsafeUnicode(combinedText).length) block("unsafe-unicode", "invisible or bidirectional Unicode control characters in the work item; remove them");
  if (!REQUIRED[kind]) return findings;
  const found = sections(description);
  if (!description.trim()) block("desc-missing", `no description; the ${kind} template is mandatory`);
  else {
    for (const alternatives of REQUIRED[kind]) {
      const body = findSection(found, alternatives);
      if (body === null) block("desc-section", `missing section "## ${alternatives[0]}"`);
      else if (CHECKBOX_REQUIRED.has(alternatives[0]) && !checkboxes(body)) block("desc-checkbox", `section "## ${alternatives[0]}" has no "- [ ]" checkbox`);
    }
    if (AUTHORED_TYPES.has(kind)) {
      const placeholder = description.match(PLACEHOLDER);
      if (placeholder) block("desc-placeholder", `placeholder "${placeholder[0]}" in the description`);
      const vietnamese = language === "en" ? vietnameseProse(description) : [];
      if (vietnamese.length) block("desc-language", `Vietnamese prose in the description (${vietnamese.slice(0, 3).join(" ")}); the map's language.tracker is en, so tracker content is English, names and quoted Figma titles excepted`);
      const words = countWords(description);
      const ceiling = { task: taskWordCeiling, "user story": storyWordCeiling, epic: epicWordCeiling }[kind];
      if (words > ceiling) block("desc-over", `${words} words > ${ceiling}; condense to PM altitude`);
      if (description.includes("```")) block("desc-codedump", "code fence in the description");
      const unquotedReadable = readable(description).replace(QUOTED, " ");
      const pathHits = unquotedReadable.match(PATHY) ?? [];
      if (pathHits.length >= 3) block("desc-codedump", "3 or more file paths in the description");
      else if (pathHits.length >= 1 || IMPL_LEAK_RE.test(unquotedReadable)) {
        block("desc-impl-leak", "description names implementation details (file path, HTTP endpoint, SQL, or function call); keep work items at product/user altitude");
      }
      const slugHits = unquotedReadable.match(DRAFT_SLUG_RE) ?? [];
      if (slugHits.length) block("draft-slug-leak", `draft slug(s) ${slugHits.slice(0, 3).join(", ")} in description; refer to the linked work item in plain words instead`);
      const checklist = findSection(found, ["checklist"]);
      if (checklist && checkboxes(checklist) > 8) block("checklist-over", `checklist has ${checkboxes(checklist)} items > 8; split the task`);
      if (checklist && BACKEND_CLOSING_RE.test(checklist)) block("checklist-backend-closing", 'remove the closing "Raised with the backend team." line from Checklist; record who was asked in "## Open questions"');
      const ac = findSection(found, ["ac", "acceptance criteria"]);
      if (ac && checkboxes(ac) > 6) block("ac-over", `${checkboxes(ac)} acceptance criteria > 6`);
      if (ac) {
        const vagueHit = prose(ac).replace(QUOTED, " ").match(VAGUE_AC_RE);
        if (vagueHit) warn("ac-vague", `acceptance criteria uses subjective qualifier "${vagueHit[0]}"; state an observable user-facing outcome`);
      }
    }
    for (const line of blockingQuestions(description).filter((line) => !TRIED.test(line))) {
      block("oq-untried", `blocking open question has no "Tried:" trail; record where you looked before it reaches the team: ${line.trim().slice(0, 80)}`);
    }
  }
  if (language === "en" && AUTHORED_TYPES.has(kind) && VN_CHAR.test(subject)) block("subject-language", "the subject carries Vietnamese; the map's language.tracker is en, so tracker content is English");
  if ((kind === "task" || kind === "bug") && !subjectTag.test(subject)) warn("subject-tag", subjectTag === COMPONENT_TAG ? "the subject has no leading [component] tag" : `the subject does not match the map's tracker.subject_tag ${subjectTag.source}`);
  if (kind === "epic" && EPIC_ROLE_TAG.test(subject)) warn("epic-role-axis", "epic subjects slice by product capability rather than engineering role tag ([BE]/[FE]/etc.)");
  const fat = description.split("\n").filter((line) => CHECKBOX_LINE.test(line) && proseWords(line) > LINE_WORD_CEILING);
  if (fat.length) warn("line-oversize", `${fat.length} checklist line(s) over ${LINE_WORD_CEILING} words: ${fat[0].trim().slice(0, 70)}…`);
  const bare = findBareFigmaNodeIds(readable(description));
  if (bare.length) block("design-ref-bare", `bare design node id(s) ${bare.slice(0, 3).join(", ")}; link the on-screen title to the frame`);
  if ((kind === "task" || kind === "bug") && estimate > OVERSIZE_HOURS) warn("estimate-oversize", `${estimate} h > ${OVERSIZE_HOURS} h; a task this big hides unknowns, split it`);
  return findings;
}

export function readiness(drafts, { updating = new Set(), ...rules } = {}) {
  const parents = new Set(drafts.map((draft) => draft.parent).filter((parent) => typeof parent === "string"));
  const lintable = drafts.filter((draft) => REQUIRED[kindOf(draft)]);
  const descOk = lintable.filter((draft) => !lintWorkPackage(draft, rules).some((finding) => finding.severity === "BLOCK")).length;
  const leaves = drafts.filter((draft) => LEAF_TYPES.has(kindOf(draft)) && !parents.has(draft.slug) && draft.id === undefined && !updating.has(draft.slug));
  const estimated = leaves.filter((draft) => typeof draft.estimate === "number").length;
  const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);
  const pctDesc = percent(descOk, lintable.length);
  const pctEst = leaves.length ? percent(estimated, leaves.length) : 100;
  const verdict = !lintable.length || pctDesc < 50 || pctEst < 40 ? "missing" : pctDesc >= 90 && pctEst >= 80 ? "ready" : "thin";
  const questions = drafts.reduce((sum, draft) => sum + blockingQuestions(draft.description ?? "").length, 0);
  return { total: drafts.length, lintable: lintable.length, descOk, leaves: leaves.length, estimated, blockingQuestions: questions, pctDesc, pctEst, verdict };
}

export const readinessLine = (stats, lang) => `readiness ${labels(lang)[`readiness.${stats.verdict}`]}: description ${stats.descOk}/${stats.lintable}, estimate ${stats.estimated}/${stats.leaves}, blocking open questions ${stats.blockingQuestions}`;

export function lintDrafts(drafts, { glossary = {}, split = null } = {}) {
  const findings = [];
  const warn = (slug, rule, message) => findings.push({ slug, severity: "WARN", rule, message });
  for (const story of split ? drafts.filter((draft) => kindOf(draft) === "user story" && draft.slug) : []) {
    const screens = drafts.filter((draft) => draft.parent === story.slug && split.ui.test(draft.subject ?? ""));
    const wires = screens.filter((draft) => split.wire.test(draft.subject));
    if (screens.length && !wires.length) warn(story.slug, "story-layers-unjoined", "the story has a UI task but no wire task; every screen gets both");
    else if (wires.length && wires.length === screens.length) warn(story.slug, "story-layers-unjoined", "the story has a wire task but no UI task; every screen gets both");
  }
  for (const [preferred, banned] of Object.entries(glossary)) {
    if (!banned?.length) continue;
    const pattern = new RegExp(`\\b(?:${banned.map(escapeRegExp).join("|")})\\b`, "i");
    for (const draft of drafts) {
      const hit = prose(`${draft.subject ?? ""}\n${draft.description ?? ""}`).replace(QUOTED, " ").match(pattern);
      if (hit) warn(draft.slug ?? draft.subject, "glossary-drift", `says "${hit[0]}" where the map's glossary fixes "${preferred}"`);
    }
  }
  const withPriority = drafts.filter((d) => typeof d?.priority === "string" && d.priority.trim());
  if (withPriority.length >= 5) {
    const counts = new Map();
    for (const d of withPriority) {
      const p = d.priority.trim().toLowerCase();
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const [topPrio, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topCount / withPriority.length > 0.65) {
      warn(withPriority[0].slug ?? withPriority[0].subject ?? "batch", "priority-monoculture", `${topCount}/${withPriority.length} items share priority "${topPrio}"; differentiate critical path from deferrable work`);
    }
  }
  return findings;
}

function main(files) {
  if (!files.length) {
    console.error("usage: task-lint.mjs <drafts.json>...   (each file: an array of { slug, type, subject, description, ... })");
    return 2;
  }
  let blocked = 0;
  const map = resolveMap(process.cwd())?.map;
  const glossary = map?.glossary ?? {};
  const rules = trackerRules(map);
  for (const file of files) {
    const drafts = JSON.parse(readFileSync(file, "utf8"));
    for (const draft of drafts) {
      const findings = lintWorkPackage(draft, rules);
      blocked += findings.filter((finding) => finding.severity === "BLOCK").length;
      const label = draft.slug ?? draft.subject;
      if (!findings.length) console.log(`clean ${label} (${countWords(draft.description ?? "")} words)`);
      for (const finding of findings) console.log(`${finding.severity} ${label}: ${finding.rule}: ${finding.message}`);
    }
    for (const finding of lintDrafts(drafts, { glossary, split: rules.split })) console.log(`WARN ${finding.slug}: ${finding.rule}: ${finding.message}`);
    console.log(readinessLine(readiness(drafts, rules), chatLanguage()));
  }
  return blocked ? 1 : 0;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
