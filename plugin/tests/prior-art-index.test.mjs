import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { agendaErrors, agendaLine, DOMAINS, entryErrors, kitEntries, parseCard, parseNote, positionErrors, privateLink, renderIndex, run, staleEntries, TIERS } from "../lib/prior-art-index.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const card = (slug, front, body = "") => parseCard({ slug, text: `---\nname: o/${slug}\nstudied: 2026-10-30\n${front}---\n\n# o/${slug}\n\n${body}` });
const note = (slug, front, body = "## Sources\n- https://example.com/post (read 2026-10-27)\n", place = "private") => parseNote({ slug, place, text: `---\n${front}---\n\nThe finding.\n\n${body}` });
const goodNote = "title: Cache the stable prefix\ndomains: cost\nuse-when: a prompt repeats across turns\nchannels: reddit, x\nverified: no\nread: 2026-10-27\ntier: community-validated\n";

test("a card is read for its name, domains, use-when line and lesson headlines", () => {
  const parsed = card("x", "domains: testing, evals\nuse-when: you gate a change on its cost\n", "## Evidence\n- link \"q\"\n\n## Lessons\n- Fail a case over its budget: touches `a.mjs:3`; gap.\n- Prefer a gate over prose (#384): cost high.\n- Tag and manifest move together (S15). Touches plugin/lib/x.mjs:1; gap\n- Every rule is a checker branch (S12); but the doc and the checker drift\n- Not covered: anything else.\n");
  assert.deepEqual(parsed, { kind: "card", slug: "x", name: "o/x", domains: ["testing", "evals"], useWhen: "you gate a change on its cost", lessons: ["Fail a case over its budget", "Prefer a gate over prose (#384)", "Tag and manifest move together (S15)", "Every rule is a checker branch (S12)"] });
});

test("a note is read for its title, domains, channels, verification, read date and source URLs", () => {
  assert.deepEqual(note("cache-prefix", goodNote), { kind: "note", slug: "cache-prefix", place: "private", name: "Cache the stable prefix", domains: ["cost"], useWhen: "a prompt repeats across turns", channels: ["reddit", "x"], verified: "no", read: "2026-10-27", tier: "community-validated", positions: [], sources: ["https://example.com/post (read 2026-10-27)"], lessons: [] });
});

test("entries rank by the user's six evidence tiers, then verification, cards count as owner-implemented, and strength is no longer read", () => {
  const experimental = note("ex", "title: A experimental\ndomains: cost\nuse-when: w\nchannels: x\nverified: yes\nread: 2026-10-27\ntier: unverified-experimental\nstrength: measured\n");
  const official = note("of", "title: Z official\ndomains: cost\nuse-when: w\nchannels: docs\nverified: no\nread: 2026-01-02\ntier: officially-documented\n");
  const verified = note("tv", "title: B tested\ndomains: cost\nuse-when: w\nchannels: blog\nverified: yes\nread: 2026-10-27\ntier: technically-verified\n");
  const order = [...renderIndex([experimental, verified, card("c", "domains: cost\nuse-when: w\n"), official]).matchAll(/^- \[([^\]]+)\]/gm)].map((match) => match[1]);
  assert.deepEqual(order, ["Z official", "o/c", "B tested", "A experimental"]);
  assert.deepEqual(TIERS, ["officially-documented", "community-validated", "owner-implemented", "technically-verified", "theoretical-recommendation", "unverified-experimental"]);
  assert.match(renderIndex([official]), /\(note, officially-documented, docs, unverified 2026-01-02\)/);
  assert.deepEqual(entryErrors([note("bad", goodNote.replace("community-validated", "vibes"))]), ["notes/bad: tier must be one of " + TIERS.join(", ")]);
  assert.deepEqual(entryErrors([note("old", goodNote.replace("tier: community-validated", "strength: measured"))]), ["notes/old: no tier: line; pick from " + TIERS.join(", ")]);
  assert.deepEqual(staleEntries([official, experimental, card("c", "domains: cost\nuse-when: w\n")], "2026-11-03").map((entry) => entry.slug), ["of"]);
});

test("an entry without domains or use-when, a domain outside the vocabulary, or a note missing a channel, verification, date or source fails", () => {
  assert.deepEqual(entryErrors([card("a", ""), card("b", "domains: testing, magic\nuse-when: w\n"), card("c", "domains: cost\nuse-when: w\n")]), [
    "a: no domains: line; pick from " + Object.keys(DOMAINS).join(", "),
    "a: no use-when: line",
    "b: domain magic is not in the vocabulary",
  ]);
  assert.deepEqual(entryErrors([note("n", "domains: cost\nuse-when: w\nchannels: tiktok\nverified: maybe\nread: soon\n", "")]), [
    "notes/n: no title: line",
    "notes/n: channel tiktok is not one of github, docs, blog, reddit, x, youtube, facebook, substack, npm, hacker-news, paper, report",
    "notes/n: verified must be yes or no",
    "notes/n: no tier: line; pick from " + TIERS.join(", "),
    "notes/n: read must be the YYYY-MM-DD the sources were read",
    "notes/n: no source URL under ## Sources",
  ]);
  assert.deepEqual(entryErrors([note("ok", goodNote)]), []);
  const reportOnly = "## Sources\n- plans/reports/research-x.md\n";
  assert.deepEqual(entryErrors([note("local", goodNote, reportOnly)]), []);
  assert.deepEqual(entryErrors([note("shared", goodNote, reportOnly, "public")]), ["notes/shared: a public note needs a public source URL"]);
});

test("the index groups every entry under each of its domains, marks notes with their channels and verification, and links private notes from the private index", () => {
  const entries = [card("a", "domains: cost, evals\nuse-when: you price a run\n", "## Lessons\n- Count tokens: x.\n"), note("p", goodNote)];
  const index = renderIndex(entries);
  assert.match(index, /^## Contents\n\n- cost: 2 entries\n- evals: 1 entry\n/m);
  assert.match(index, /^## cost: /m);
  assert.match(index, /^- \[o\/a\]\(a\.md\): you price a run\n  - Count tokens$/m);
  assert.match(index, /^- \[Cache the stable prefix\]\(notes\/p\.md\) \(note, community-validated, reddit, x, unverified 2026-10-27\): a prompt repeats across turns$/m);
  assert.ok(index.indexOf("## cost:") < index.indexOf("## evals:"));
  assert.doesNotMatch(index, /^## testing:/m);
  const privateIndex = renderIndex(entries, { link: privateLink });
  assert.match(privateIndex, /\]\(\.\.\/a\.md\)/);
  assert.match(privateIndex, /\]\(notes\/p\.md\)/);
});

test("every prior-art entry names its domains and use, and the committed knowledge index lists the public entries", () => {
  const entries = kitEntries(REPO);
  assert.ok(entries.filter((entry) => entry.kind === "card").length >= 30);
  assert.ok(entries.every((entry) => entry.kind === "card" || entry.place === "public"));
  assert.deepEqual(entryErrors(entries), []);
  assert.equal(readFileSync(join(REPO, "docs/prior-art/index.md"), "utf8"), renderIndex(entries), "run node plugin/scripts/prior-art-index.mjs write");
});

const HEADER = "| id | question | asked | surface | status | tier | answer | next | keywords |\n|---|---|---|---|---|---|---|---|---|\n";
const row = (cells) => `| ${cells.join(" | ")} |\n`;
const open = (id, next) => row([id, "how do skills inherit research", "261116 L12", "docs/prior-art", "open", "-", "-", next, "research, inherit"]);
const answered = row(["Q09", "is graphify worth it", "261018 L40", "ADR 0011", "answered", "technically-verified", "notes/graphify.md", "release", "graphify, code graph"]);

test("the agenda is a capped table whose rows carry a status, a tier, an answer unless open, a trigger and keywords", () => {
  assert.deepEqual(agendaErrors(HEADER + open("Q01", "261120") + answered, "2026-11-18"), { errors: [], open: 1, due: 0 });
  assert.equal(agendaErrors(HEADER + open("Q01", "261118"), "2026-11-18").due, 1);
  assert.equal(agendaErrors(HEADER + open("Q01", "release"), "2026-11-18").due, 0);
  const settledPast = HEADER
    + row(["Q05", "q", "261101", "ADR 0010", "answered", "technically-verified", "notes/a.md", "261101", "a, b"])
    + row(["Q06", "q", "261101", "ADR 0011", "rejected", "owner-implemented", "notes/b.md", "261101", "c, d"])
    + row(["Q07", "q", "261101", "ADR 0009", "parked", "owner-implemented", "procedure.md", "261101", "e, f"]);
  assert.deepEqual(agendaErrors(settledPast, "2026-11-18"), { errors: [], open: 0, due: 1 });
  const broken = HEADER
    + row(["Q02", "q", "261116", "s", "maybe", "-", "-", "261120", "a, b"])
    + row(["Q03", "q", "261116", "s", "answered", "vibes", "-", "261120", "a, b"])
    + row(["Q04", "q", "261116", "s", "open", "-", "-", "someday", ""]);
  assert.deepEqual(agendaErrors(broken, "2026-11-18").errors, [
    "agenda Q02: status must be one of open, answered, rejected, parked, unmeasured",
    "agenda Q03: tier must be one of " + TIERS.join(", ") + ", or - while open",
    "agenda Q03: an answered row needs an answer link",
    "agenda Q04: next must be yymmdd or one of release, model, failure",
    "agenda Q04: keywords needs 2 to 6 terms",
  ]);
  const full = HEADER + Array.from({ length: 41 }, (_, i) => open(`Q${String(i + 1).padStart(2, "0")}`, "release")).join("");
  assert.deepEqual(agendaErrors(full, "2026-11-18").errors, ["agenda: 41 rows, the cap is 40; merge or displace a row"]);
  assert.deepEqual(agendaErrors("| id | question |\n|---|---|\n", "2026-11-18").errors, ["agenda: the header must be | id | question | asked | surface | status | tier | answer | next | keywords |"]);
});

test("agendaLine counts open and due rows and points at the agenda", () => {
  const dir = tempDir("tedy-agenda-");
  const file = join(dir, "agenda.md");
  writeFileSync(file, "# Agenda\n\n" + HEADER + open("Q01", "261101") + open("Q02", "release") + answered);
  assert.equal(agendaLine(file, "2026-11-18"), `Agenda: 2 open, 1 due → ${file}`);
  assert.equal(agendaLine(join(dir, "missing.md"), "2026-11-18"), null);
});

test("a position with a kit-status line names kit-surfaces that exist in the repo", () => {
  const position = (surfaces) => ({ slug: "p", text: `---\ntitle: t\nkit-status: conforms (ADR 0019)\n${surfaces === null ? "" : `kit-surfaces: ${surfaces}\n`}---\n\nbody\n` });
  assert.deepEqual(positionErrors([position("plugin/skills/dev, tedy:review-pr, ADR 0019")], REPO), []);
  assert.deepEqual(positionErrors([position("plugin/skills/learn, tedy:learn, ADR 0999")], REPO), [
    "positions/p: kit-surfaces names plugin/skills/learn, which does not exist",
    "positions/p: kit-surfaces names tedy:learn, which has no plugin/skills/learn",
    "positions/p: kit-surfaces names ADR 0999, which has no docs/adr/0999-*.md",
  ]);
  assert.deepEqual(positionErrors([position(null)], REPO), ["positions/p: a kit-status line needs a kit-surfaces line"]);
});

test("check --private reads that private folder, checks its agenda and positions, and fails when the folder is missing", () => {
  const dir = tempDir("tedy-private-");
  mkdirSync(join(dir, "notes"));
  mkdirSync(join(dir, "positions"));
  writeFileSync(join(dir, "notes", "n.md"), `---\n${goodNote}---\n\nThe finding.\n\n## Sources\n- https://example.com/post (read 2026-10-27)\n`);
  writeFileSync(join(dir, "agenda.md"), HEADER + row(["Q01", "q", "261116", "s", "maybe", "-", "-", "release", "a, b"]));
  writeFileSync(join(dir, "positions", "p.md"), "---\nkit-status: conforms\nkit-surfaces: plugin/skills/dev\n---\n");
  const codes = [];
  const exit = (code) => { codes.push(code); throw new Error(`exit ${code}`); };
  const errors = [];
  const original = { exit: process.exit, error: console.error, log: console.log };
  Object.assign(process, { exit });
  console.error = (line) => errors.push(line);
  console.log = () => {};
  try {
    assert.throws(() => run(["check", "--private", dir], REPO), /exit 1/);
    assert.deepEqual(errors, ["agenda Q01: status must be one of open, answered, rejected, parked, unmeasured"]);
    errors.length = 0;
    assert.throws(() => run(["check", "--private", join(dir, "absent")], REPO), /exit 1/);
    assert.match(errors.join("\n"), /private folder .* does not exist/);
  } finally {
    Object.assign(process, { exit: original.exit });
    console.error = original.error;
    console.log = original.log;
  }
});
