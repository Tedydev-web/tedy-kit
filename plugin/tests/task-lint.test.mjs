import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { countWords, lintDrafts, lintWorkPackage, readiness, trackerLanguage, trackerRules } from "../lib/task-lint.mjs";
import { fakeOpenProject, world } from "./fake-services-for-tests.mjs";

const STYLE = readFileSync(new URL("../shared/style/tracker-task.md", import.meta.url), "utf8");
const SAMPLES = [...STYLE.matchAll(/### \d+\. ([^:\n]+): #\d+ ([^\n]+)\n\n```markdown\n([\s\S]*?)\n```/g)].map((match) => ({
  type: /story/i.test(match[1]) ? "User story" : /bug/i.test(match[1]) ? "Bug" : "Task",
  subject: match[2],
  description: match[3],
}));
const blocks = (draft) => lintWorkPackage(draft).filter((finding) => finding.severity === "BLOCK").map((finding) => finding.rule);
const task = SAMPLES.find((sample) => sample.subject.startsWith("[FE] Cart limit"));

test("every published sample in the style file passes", () => {
  assert.equal(SAMPLES.length, 6);
  for (const sample of SAMPLES) assert.deepEqual(blocks(sample), [], sample.subject);
});

test("word count leaves out headings, checkbox markers and URLs", () => {
  assert.equal(countWords("## Goal\nShow the pop-up.\n\n## Checklist\n- [ ] Add it.\n- [x] See https://example.com/a-b-c"), 7);
});

test("a missing section, an empty checklist and a code fence are blocked", () => {
  assert.ok(blocks({ ...task, description: task.description.replace("## AC", "## Notes") }).includes("desc-section"));
  assert.ok(blocks({ ...task, description: task.description.replace(/- \[ \]/g, "-") }).includes("desc-checkbox"));
  assert.ok(blocks({ ...task, description: `${task.description}\n\`\`\`ts\nconst a = 1;\n\`\`\`` }).includes("desc-codedump"));
});

test("three file paths are scope leak", () => {
  assert.ok(blocks({ ...task, description: `${task.description}\nTouch src/a/b.ts, src/c/d.tsx and api/space-api.ts.` }).includes("desc-codedump"));
});

test("length, checklist and AC ceilings are enforced", () => {
  assert.ok(blocks({ ...task, description: `${task.description}\n${"word ".repeat(200)}` }).includes("desc-over"));
  const nine = Array.from({ length: 9 }, (_, index) => `- [ ] Item ${index}.`).join("\n");
  assert.ok(blocks({ ...task, description: task.description.replace("## AC", `${nine}\n\n## AC`) }).includes("checklist-over"));
  const seven = Array.from({ length: 7 }, (_, index) => `- [ ] Check ${index}.`).join("\n");
  assert.ok(blocks({ ...task, description: task.description.replace("## AC\n", `## AC\n${seven}\n`) }).includes("ac-over"));
});

test("Vietnamese prose and placeholders are blocked, while names and quoted frame titles pass", () => {
  assert.ok(blocks({ ...task, description: `${task.description}\nCần làm thêm phần này nha.` }).includes("desc-language"));
  assert.deepEqual(blocks({ ...task, description: `${task.description}\nWiring is Sam's task; frame "Trang chọn ví".` }), []);
  assert.ok(blocks({ ...task, description: `${task.description}\nTBD after the PM answers.` }).includes("desc-placeholder"));
  assert.ok(blocks({ ...task, subject: "[FE] Màn chọn ví" }).includes("subject-language"));
});

test("a task subject without a component tag is a warning while a bare node id is blocked", () => {
  const findings = lintWorkPackage({ ...task, subject: "Vault limit pop-up", description: `${task.description}\nSee 4408:8157.` });
  assert.deepEqual(findings.map((finding) => `${finding.severity} ${finding.rule}`).sort(), ["BLOCK design-ref-bare", "WARN subject-tag"]);
});

test("a task estimated over 16 hours is a warning to split it; 16 hours passes", () => {
  assert.deepEqual(lintWorkPackage({ ...task, estimate: 20 }).map((finding) => `${finding.severity} ${finding.rule}`), ["WARN estimate-oversize"]);
  assert.deepEqual(lintWorkPackage({ ...task, estimate: 16 }), []);
});

const story = SAMPLES.find((sample) => sample.type === "User story");
const withQuestion = (line) => ({ ...task, description: task.description.replace("## Open questions\n", `## Open questions\n- ${line}\n`) });

test("a blocking open question needs a Tried trail; plain questions in the published style stay exempt", () => {
  assert.ok(task.description.includes("## Open questions"));
  assert.ok(blocks(withQuestion("Blocking: the limit is 3 or 5? Asked the PM.")).includes("oq-untried"));
  assert.ok(!blocks(withQuestion("Blocking: the limit is 3 or 5? Tried: PRD UC_SW_05 BR2, Figma 4408-8157, BE origin/dev; asked the PM.")).includes("oq-untried"));
  assert.ok(!blocks(withQuestion("The limit lives in code; asked the PM.")).includes("oq-untried"));
});

const good = (slug, extra = {}) => ({ ...task, slug, estimate: 2, parent: "story-a", ...extra });
const bare = { slug: "t-bare", type: "Task", subject: "[BE] Validate mining", description: "", parent: "story-a" };
const storyDraft = { ...story, slug: "story-a" };

test("readiness follows pg thresholds: mixed is thin, clean is ready, bare or unproven is missing", () => {
  const mixed = readiness([storyDraft, good("t-good"), bare]);
  assert.deepEqual([mixed.lintable, mixed.descOk, mixed.leaves, mixed.estimated], [3, 2, 2, 1]);
  assert.equal(mixed.verdict, "thin");
  assert.equal(readiness([storyDraft, good("t-1"), good("t-2")]).verdict, "ready");
  assert.equal(readiness([{ ...bare, parent: undefined }]).verdict, "missing");
  assert.equal(readiness([{ slug: "m", type: "Milestone", subject: "M" }]).verdict, "missing");
  assert.equal(readiness([storyDraft, good("t-1", { estimate: undefined }), good("t-2", { estimate: undefined })]).verdict, "missing");
  const blocking = good("t-q", { description: withQuestion("Blocking: which wallet pays? Tried: PRD UC_SW_13.").description });
  assert.equal(readiness([storyDraft, blocking]).blockingQuestions, 1);
});

const SPLIT = { ui: "(?i:^\\[(?:FE|Admin-FE)\\])", wire: "(?i:^\\[[^\\]]+\\]\\s+Wire\\b)" };

test("with the map's tracker.split, a new story with a UI task and no wire task, or the reverse, is flagged; a story referenced by id is not", () => {
  const ui = good("t-ui", { subject: "[FE] Name sheet" });
  const wire = good("t-wire", { subject: "[FE] Wire the name sheet to the API" });
  const { split } = trackerRules({ tracker: { split: SPLIT } });
  const rules = (drafts) => lintDrafts(drafts, { split }).map((finding) => `${finding.slug}:${finding.rule}`);
  assert.deepEqual(rules([storyDraft, ui]), ["story-a:story-layers-unjoined"]);
  assert.deepEqual(rules([storyDraft, wire]), ["story-a:story-layers-unjoined"]);
  assert.deepEqual(rules([storyDraft, ui, wire]), []);
  assert.deepEqual(rules([{ ...ui, parent: 21270 }]), []);
  assert.deepEqual(rules([storyDraft, good("t-lower", { subject: "[fe] Name sheet" })]), ["story-a:story-layers-unjoined"]);
});

test("without tracker.split the UI and wire rule is off", () => {
  const ui = good("t-ui", { subject: "[FE] Name sheet" });
  assert.equal(trackerRules({ tracker: {} }).split, null);
  assert.equal(trackerRules(undefined).split, null);
  assert.deepEqual(lintDrafts([storyDraft, ui], { split: trackerRules({ tracker: { type: "openproject" } }).split }), []);
  assert.deepEqual(lintDrafts([storyDraft, ui]), []);
});

test("the subject tag pattern and the task word ceiling come from the map, with today's values when unset", () => {
  const defaults = trackerRules({ language: { tracker: "en" }, tracker: { type: "openproject" } });
  assert.deepEqual([defaults.language, defaults.subjectTag.source, defaults.taskWordCeiling], ["en", "^\\[[^\\]]{1,12}\\]\\s", 220]);
  const custom = trackerRules({ tracker: { subject_tag: "^[A-Z]+-\\d+ ", task_word_ceiling: 400 } });
  const warns = (draft, rules) => lintWorkPackage(draft, rules).map((finding) => finding.rule);
  assert.ok(warns(task, custom).includes("subject-tag"));
  assert.ok(!warns({ ...task, subject: "WEB-12 Cart limit pop-up" }, custom).includes("subject-tag"));
  assert.ok(!warns(task, defaults).includes("subject-tag"));
  const long = { ...task, description: `${task.description}\n${"word ".repeat(200)}` };
  assert.ok(warns(long, defaults).includes("desc-over"));
  assert.ok(!warns(long, custom).includes("desc-over"));
  assert.ok(warns({ ...story, description: `${story.description}\n${"word ".repeat(200)}` }, custom).includes("desc-over"));
  const leaf = good("t-long", { description: long.description });
  assert.equal(readiness([storyDraft, leaf]).descOk, 1);
  assert.equal(readiness([storyDraft, leaf], custom).descOk, 2);
});

test("the user story and epic word ceilings come from the map, with 180 and 300 when unset", () => {
  const defaults = trackerRules({ tracker: { type: "openproject" } });
  assert.deepEqual([defaults.storyWordCeiling, defaults.epicWordCeiling], [180, 300]);
  const custom = trackerRules({ tracker: { story_word_ceiling: 400, epic_word_ceiling: 120 } });
  const over = (draft, rules) => lintWorkPackage(draft, rules).find((finding) => finding.rule === "desc-over")?.message;
  const longStory = { ...story, description: `${story.description}\n${"word ".repeat(200)}` };
  assert.match(over(longStory, defaults), /> 180;/);
  assert.equal(over(longStory, custom), undefined);
  const epic = {
    type: "Epic",
    subject: "Cart limits",
    description: "## Outcome\nA shopper sees the cart limit.\n\n## Context\nThe cart has a limit.\n\n## Acceptance criteria\n- [ ] The limit shows.\n\n## Definition of done\n- [ ] Shipped.\n",
  };
  const longEpic = { ...epic, description: `${epic.description}\n${"word ".repeat(150)}` };
  assert.equal(over(longEpic, defaults), undefined);
  assert.match(over(longEpic, custom), /> 120;/);
  assert.match(over({ ...epic, description: `${epic.description}\n${"word ".repeat(300)}` }, defaults), /> 300;/);
});

test("a tracker rule that is not a valid regular expression or ceiling names its key", () => {
  assert.throws(() => trackerRules({ tracker: { story_word_ceiling: 1.5 } }), /tracker\.story_word_ceiling must be a whole number from 1, got 1\.5/);
  assert.throws(() => trackerRules({ tracker: { epic_word_ceiling: "300" } }), /tracker\.epic_word_ceiling must be a whole number from 1, got "300"/);
  assert.throws(() => trackerRules({ tracker: { subject_tag: "([" } }), /tracker\.subject_tag "\(\[" is not a valid regular expression/);
  assert.throws(() => trackerRules({ tracker: { split: { ui: "^\\[FE\\]", wire: "(" } } }), /tracker\.split\.wire "\(" is not a valid regular expression/);
  assert.throws(() => trackerRules({ tracker: { split: { ui: "^\\[FE\\]" } } }), /tracker\.split needs both split\.ui and split\.wire, as regular expressions/);
  assert.throws(() => trackerRules({ tracker: { task_word_ceiling: 0 } }), /tracker\.task_word_ceiling must be a whole number from 1/);
});

test("glossary drift is flagged in prose but not in code spans, quoted copy or placeholders", () => {
  const glossary = { "shared wallet": ["space"] };
  const drift = lintDrafts([good("t-1", { subject: "[FE] Space name sheet" })], { glossary });
  assert.equal(drift.length, 1);
  assert.equal(drift[0].rule, "glossary-drift");
  const clean = good("t-2", { description: `${task.description}\nToast "You left {space}" and \`space\` stay as written.` });
  assert.deepEqual(lintDrafts([clean], { glossary }), []);
});

test("updates of existing work packages are not asked for an estimate", () => {
  const update = good("t-u", { id: 21298, estimate: undefined, parent: 21270 });
  assert.equal(readiness([update]).verdict, "ready");
  assert.equal(readiness([good("t-s", { estimate: undefined, parent: 21270 })], { updating: new Set(["t-s"]) }).verdict, "ready");
  assert.equal(readiness([good("t-n", { estimate: undefined, parent: 21270 })]).verdict, "missing");
});

test("the readiness line names the verdict in the chat language", async () => {
  const { readinessLine } = await import("../lib/task-lint.mjs");
  const stats = { verdict: "missing", descOk: 0, lintable: 1, estimated: 0, leaves: 1, blockingQuestions: 0 };
  assert.match(readinessLine(stats, "vi"), /^readiness thiếu nặng:/);
  assert.match(readinessLine(stats, "en"), /^readiness not ready:/);
});

test("the description language follows language.tracker: English by default, Vietnamese prose allowed with vi", () => {
  const vietnamese = { ...task, subject: "[FE] Màn chọn ví", description: `${task.description}\nCần làm thêm phần này nha.` };
  const rules = (draft, options) => lintWorkPackage(draft, options).map((finding) => finding.rule);
  assert.ok(rules(vietnamese).includes("desc-language"));
  assert.ok(rules(vietnamese, { language: "en" }).includes("subject-language"));
  assert.deepEqual(rules(vietnamese, { language: "vi" }).filter((rule) => /language/.test(rule)), []);
  assert.match(lintWorkPackage(vietnamese).find((finding) => finding.rule === "desc-language").message, /language\.tracker is en/);
  assert.equal(readiness([vietnamese], { language: "vi" }).descOk, 1);
  assert.equal(readiness([vietnamese]).descOk, 0);
  assert.equal(trackerLanguage({ language: { tracker: "vi" } }), "vi");
  assert.equal(trackerLanguage({ language: { pr_review: "vi" } }), "en");
  assert.equal(trackerLanguage(undefined), "en");
});

test("the OpenProject preview warns on a story's UI and wire split only when the map sets tracker.split, and reads the map's ceiling", async () => {
  const op = await fakeOpenProject();
  try {
    const drafts = [storyDraft, good("t-ui", { subject: "[FE] Name sheet", description: `${task.description}\n${"word ".repeat(200)}` })];
    const preview = async (tracker) => {
      const w = world({ opUrl: op.url, map: { name: "w", tracker: { type: "openproject", ...tracker } } });
      w.file("drafts.json", JSON.stringify(drafts));
      return (await w.run("openproject", ["preview", "drafts.json", "--project", "183"])).out;
    };
    const unset = await preview({});
    assert.doesNotMatch(unset, /story-layers-unjoined/);
    assert.match(unset, /lint desc-over/);
    const set = await preview({ split: SPLIT, task_word_ceiling: 400 });
    assert.match(set, /^warn story-a: story-layers-unjoined: /m);
    assert.doesNotMatch(set, /lint desc-over/);
    assert.deepEqual(op.calls, []);
  } finally {
    op.server.close();
  }
});

test("a work package whose subject or description carries a credential-shaped value is blocked", () => {
  const value = ["gh", "p_", "a1".repeat(18)].join("");
  assert.ok(blocks({ ...task, description: task.description.replace("## AC", `Staging key ${value}\n\n## AC`) }).includes("credential"));
  assert.ok(blocks({ ...task, subject: `${task.subject} ${value}` }).includes("credential"));
  assert.equal(blocks(task).includes("credential"), false);
  assert.ok(lintWorkPackage({ type: "Bug", subject: "[FE] Login fails", description: `## AC\n- [ ] Login works with ${value}` }).some((finding) => finding.rule === "credential" && finding.severity === "BLOCK"));
});
