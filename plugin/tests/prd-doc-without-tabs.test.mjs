import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./fake-services-for-tests.mjs";

const SPEC = "FR-12: Refunds\nRules\nRefunds lower the total.\nFR-13: Fees\nRules\nThe fee is shown once.\n";
const FORMAT = { heading: "^(FR-\\d+): (\\S.*)$", fields: ["Rules"] };

test("prd-section reads the whole Doc export when the map has prd.doc without prd.tabs, and index takes no tab without a map", async () => {
  const w = world({ map: { name: "w", prd: { doc: "D", ...FORMAT } }, web: { tabs: { "": SPEC } } });
  const index = await w.run("prd-section", ["index", "D"]);
  assert.equal(index.code, 0, index.out);
  assert.match(index.out, /^FR-12: Refunds · \d+ words$/m);
  assert.match(index.out, /^FR-13: Fees · \d+ words$/m);
  const find = await w.run("prd-section", ["find", "D", "FR-12", "Rules"]);
  assert.equal(find.code, 0, find.out);
  assert.match(find.out, /^## FR-12 · Rules\nRefunds lower the total\.$/m);
  const miss = await w.run("prd-section", ["find", "D", "FR-99"]);
  assert.equal(miss.code, 1);
  assert.match(miss.out, /^0 hits for "FR-99" in D\. tried: text "FR-99" in 2 use cases/m);
  assert.doesNotMatch(`${index.out}${find.out}${miss.out}`, /undefined/);
  const bare = world({ map: null, web: { tabs: { "": "UC_SW_01: Pay\nDescription\nPays.\n" } } });
  const unmapped = await bare.run("prd-section", ["index", "D"]);
  assert.equal(unmapped.code, 0, unmapped.out);
  assert.match(unmapped.out, /^UC_SW_01: Pay · \d+ words$/m);
});

test("Doc comments on a map without prd.tabs are checked against the whole Doc and anchored by their quote, in whichever tab holds it", async () => {
  const paragraph = (content) => ({ startIndex: 1, paragraph: { elements: [{ startIndex: 1, textRun: { content } }] } });
  const document = { tabs: [{ tabProperties: { tabId: "t.0" }, documentTab: { body: { content: [paragraph("FR-12: Refunds\nRules\nRefunds lower the total.\n")] } } }, { tabProperties: { tabId: "t.1" }, documentTab: { body: { content: [paragraph("FR-13: Fees\nRules\nThe fee is shown once.\n")] } } }] };
  const map = { name: "p", repos: [{ path: ".", role: "FE" }], language: { pr_review: "en", doc_figma: "en" }, prd: { doc: "D", ...FORMAT } };
  const w = world({ mode: "ask", web: { tabs: { "": SPEC }, document }, map });
  const item = { group: "A", where: "FR-13 Rules", quote: "The fee is shown once.", comment: "Which wallet pays the fee?" };
  w.file("items.json", JSON.stringify({ title: "Fees", items: [item] }));
  const lint = await w.run("doc-comment-file", ["items.json"]);
  assert.equal(lint.code, 0, lint.out);
  const html = lint.out.trim().split("\n").at(-1);
  const dry = await w.run("doc-comment-file", ["post", "items.json", "--html", html]);
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /^approval lines:\nDoc · FR-13 Rules\nquote: The fee is shown once\.\nWhich wallet pays the fee\?$/m);
  const apply = await w.run("doc-comment-file", ["post", "items.json", "--html", html, "--apply", "--doc", "D"]);
  assert.equal(apply.code, 0, apply.out);
  assert.match(apply.out, /^WRITE → Google Doc D tab t\.1 : 1 comment anchored at 19–41$/m);
  assert.match(apply.out, /^posted \d+ · FR-13 Rules$/m);
  assert.doesNotMatch(`${lint.out}${dry.out}${apply.out}`, /undefined/);
  const epic = world({ mode: "ask", web: { tabs: { "": SPEC }, document }, map });
  epic.file("items.json", JSON.stringify({ title: "Fees", items: [{ ...item, epic: "03" }] }));
  const refused = await epic.run("doc-comment-file", ["items.json"]);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /#1 EPIC 03 · FR-13 Rules: the map has no prd\.tabs, so an item names no epic; leave "epic" out/);
});

const READY = { name: "w", repos: [{ path: ".", role: "FE" }], language: { pr_review: "en" } };

test("doctor checks the PRD export of a prd.doc without prd.tabs by reading the whole Doc", async () => {
  const shared = world({ map: { ...READY, prd: { doc: "D" } }, web: { tabs: { "": SPEC } } });
  assert.match((await shared.run("project-map", ["doctor"])).out, /^ok PRD export: D$/m);
  const login = world({ map: { ...READY, prd: { doc: "D" } }, web: { tabs: { "": "<!doctype html><html></html>" } } });
  assert.match((await login.run("project-map", ["doctor"])).out, /^fail PRD export: PRD D is not readable without login \(HTTP 200\); ask the user to share the doc by link or export the doc$/m);
  const tabbed = world({ map: { ...READY, prd: { doc: "D", tabs: { "03": { tab: "t.3" } } } }, web: { tabs: { "t.3": SPEC } } });
  assert.match((await tabbed.run("project-map", ["doctor"])).out, /^ok PRD export: D t\.3$/m);
});

test("prd-section still takes a tab id after the doc when the map splits the PRD into tabs", async () => {
  const w = world({ map: { name: "w", prd: { doc: "D", tabs: { "03": { tab: "t.3" } }, ...FORMAT } }, web: { tabs: { "t.3": SPEC, "": "" } } });
  const find = await w.run("prd-section", ["find", "D", "t.3", "FR-13"]);
  assert.equal(find.code, 0, find.out);
  assert.match(find.out, /^## FR-13 · Rules\nThe fee is shown once\.$/m);
  const usage = await w.run("prd-section", ["find", "D", "t.3"]);
  assert.equal(usage.code, 2);
  assert.match(usage.out, /usage: prd-section\.mjs index <doc-id> \[<tab-id>\]/);
});
