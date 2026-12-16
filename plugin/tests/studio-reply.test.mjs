import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { renderReply } from "../lib/studio-reply.mjs";

const doc = { lead: "Đi tàu sớm.", note: "Chưa tính thời gian chờ.", blocks: [
  { type: "compare", title: "Thời gian", source: "Lịch mẫu", unit: "phút", series: ["Trước", "Sau"], rows: [["Tàu", 30, 20], ["Xe", 0, 40]] },
  { type: "checklist", title: "Hành lý", rows: [["Vé", true], ["Nước", false]] },
  { type: "details", title: "Tra cứu", rows: [["Ga nào?", "Ga <B> & C"]] }
] };

test("one set of facts powers T3, portable and text delivery", () => {
  const inline = renderReply(doc, { t3Inline: true });
  const portable = renderReply(doc);
  const text = renderReply(doc, { text: true });
  for (const value of [doc.lead, doc.note, "Lịch mẫu", "30 phút", "Sau", "0 phút", "Vé", "Nước", "Ga nào?"]) {
    for (const output of [inline, portable, text]) assert.ok(output.includes(value), value);
  }
  assert.match(text, /Ga <B> & C/);
  assert.match(inline, /Ga &lt;B&gt; &amp; C/);
  assert.match(inline, /width:75%/);
  assert.match(inline, /data-t3-inline/);
  assert.doesNotMatch(inline, /\dvh|<iframe|<script src|localStorage|fetch\(/);
  assert.match(inline, /<details name=/);
  assert.match(inline, /class="fraction"/);
  assert.match(inline, /1 \/ 2/);
  assert.match(inline, /role="status"/);
  assert.doesNotMatch(portable, /data-t3-inline/);
  assert.match(portable, /prefers-color-scheme/);
});

test("reject malformed or unsafe data before producing either format", () => {
  const bar = doc.blocks[0];
  for (const invalid of [
    { blocks: [] }, { lead: " " }, { lang: "xx" }, { onload: "run" },
    ...[{ ...bar, source: "" }, { ...bar, unit: null }, { ...bar, series: ["A","A"] },
      { ...bar, rows: [["A", null, 1]] }, { ...bar, rows: [["A", -3, 2]] },
      { ...bar, rows: [["A", 3]] }, { ...bar, rows: [["A", Infinity, 1]] },
      { ...bar, rows: [["A", Number.MAX_SAFE_INTEGER + 1, 1]] },
      { ...bar, type: "metrics" }, { ...bar, type: "constructor" },
      { ...doc.blocks[1], rows: [["One","false"]] },
      { ...doc.blocks[1], rows: [["One",false],["One",true]] },
      { ...doc.blocks[2], rows: [["Question","token=" + "b".repeat(32)]] },
      { type: "score", title: "Test", source: "rubric", max: 5, rows: [["A",6]] },
    ].map(block => ({ blocks: [block] }))
  ]) for (const text of [true,false]) assert.throws(() => renderReply({ ...doc, ...invalid }, { text }));
});

test("mixed reading tasks preserve order, scale and all labels, even without script", () => {
  const blocks = [
    { type: "metrics", title: "Summary", source: "Logs", rows: [["Events","37"]] },
    { type: "score", title: "Rubric", source: "Manual", max: 10, rows: [["Detail",8]] },
    { type: "list", title: "Issues", rows: [["Cause","Cable"]] },
    { type: "cards", title: "Concepts", rows: [["Phase","Input"]] },
    { type: "status", title: "Tests", rows: [["Power","Missing","Need adapter"]] },
    { type: "flow", title: "Path", rows: [["Source","AC"],["Target","DC"]] },
    { type: "trend", title: "Series", unit: "W", source: "Meter", rows: [["Thu",0],["Fri",0]] }
  ];
  const data = { lang: "en", lead: "Check the cable.", blocks };
  for (const text of [true,false]) {
    const output = renderReply(data, { text });
    assert.doesNotMatch(output, /NaN|Infinity/);
    for (const v of blocks.flatMap(b => [b.title, ...b.rows.flat()])) assert.ok(output.includes(String(v)));
    if (!text) {
      assert.match(output, /<polyline/);
      assert.match(output, /8 \/ 10/);
      assert.ok(output.indexOf("Summary") < output.indexOf("Path"));
    }
  }
});

test("CLI creates private new reports only and refuses unsupported flags or embedded markup", () => {
  const cwd = tempDir("reply-");
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/studio.mjs", import.meta.url)), "reply", "input.json", ...args], { cwd, encoding: "utf8" });
  const input = { ...doc, lead: "</script><img src=x onerror=alert(1)>" };
  writeFileSync(cwd+"/input.json",JSON.stringify(input));
  const ok = run("--out","result.html","--t3-inline");
  assert.equal(ok.status, 0, ok.stderr);
  const html = readFileSync(cwd+"/result.html","utf8");
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.equal(run("--text").stdout.trim(),renderReply(input,{ text: true }).trim());
  for (const args of [[],["--out","result.html"],["--out","input.json"],["--fake"],["--text","--t3-inline"]]) assert.notEqual(run(...args).status,0);
  assert.equal(readFileSync(cwd+"/result.html","utf8"),html);
});

test("trend positions match equal columns and disclosures are scoped per block", () => {
  const trend = { type: "trend", title: "Weather", unit: "mm", source: "Daily", rows: [["Sunday",0],["Monday",4],["Tuesday",0],["Wednesday",7]] };
  const html = renderReply({ ...doc, blocks: [trend, doc.blocks[2], doc.blocks[2]] });
  assert.match(html, /cx="50"/);
  assert.match(html, /cx="350"/);
  assert.match(html, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(html, /<details name="group-1">/);
  assert.match(html, /<details name="group-2">/);
});

test("scriptless checklist is read-only with the same initial fraction", () => {
  const html = renderReply(doc).split("<script>")[0];
  assert.equal(html.match(/<input disabled/g).length, 2);
  assert.match(html, /<output[^>]*>1 \/ 2<\/output>/);
  assert.match(html, /stroke-dasharray="1 2"/);
});

test("the on-demand example stays executable and preserves the qualifying note in text", () => {
  const guide = readFileSync(new URL("../shared/visual-replies.md", import.meta.url), "utf8");
  const input = JSON.parse(guide.split("```json")[1].split("```")[0]);
  assert.ok(renderReply(input).includes(input.note));
  assert.ok(renderReply(input, { text: true }).includes(input.note));
  const trend = { type: "trend", title: "Days", source: "Meter", unit: "L", rows: Array.from({ length: 7 }, (_, i) => ["D" + i, i]) };
  assert.throws(() => renderReply({ ...doc, blocks: [trend] }), /row count/);
});
