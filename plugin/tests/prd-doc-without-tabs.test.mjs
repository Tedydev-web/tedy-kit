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

test("prd-section still takes a tab id after the doc when the map splits the PRD into tabs", async () => {
  const w = world({ map: { name: "w", prd: { doc: "D", tabs: { "03": { tab: "t.3" } }, ...FORMAT } }, web: { tabs: { "t.3": SPEC, "": "" } } });
  const find = await w.run("prd-section", ["find", "D", "t.3", "FR-13"]);
  assert.equal(find.code, 0, find.out);
  assert.match(find.out, /^## FR-13 · Rules\nThe fee is shown once\.$/m);
  const usage = await w.run("prd-section", ["find", "D", "t.3"]);
  assert.equal(usage.code, 2);
  assert.match(usage.out, /usage: prd-section\.mjs index <doc-id> \[<tab-id>\]/);
});
