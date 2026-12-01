import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkItems, commentLink, docOf, pendingItems, postPending, renderFile } from "../lib/doc-comment-file.mjs";
import { anchorComment, insertAnchored } from "../lib/gdoc-comments.mjs";
import { quoteCount } from "../lib/prd-section.mjs";

const TAB = "UC_SW_13 Pay\nCrypto takes the price in USDT and the fee in GRAM from the payer[a]\nThe fee is shown once.\nthe FEE is shown once.\nSplit across\nlines here.\n[a]A reviewer comment mentioning Crypto takes the price in USDT\n";
const tabOf = (epic) => ({ "09": "t.9" })[epic];
const item = (overrides) => ({ group: "A", epic: "09", where: "UC_SW_13 BR1", quote: "Crypto takes the price in USDT and the fee in GRAM from the payer", comment: "Ví nào trả a?", ...overrides });

test("quoteCount matches like Ctrl+F: case-insensitive, within one paragraph, ignoring the comment footer", () => {
  assert.equal(quoteCount("crypto takes the price in USDT", TAB), 1);
  assert.equal(quoteCount("the fee is shown once.", TAB), 2);
  assert.equal(quoteCount("Split across lines here.", TAB), 0);
  assert.equal(quoteCount("   ", TAB), 0);
});

test("checkItems passes a passage found exactly once and a clean comment", () => {
  assert.deepEqual(checkItems([item({})], { "t.9": TAB }, tabOf, "vi"), []);
});

test("checkItems refuses passages found zero or several times, tagged comments, unknown epics and groups", () => {
  const problems = checkItems(
    [item({ quote: "The fee is shown once." }), item({ quote: "not in the PRD" }), item({ comment: "@Hùng xem giúp e" }), item({ epic: "99" }), item({ group: "C" })],
    { "t.9": TAB },
    tabOf,
    "vi",
  );
  assert.match(problems[0], /#1 .*appears 2 times/);
  assert.match(problems[1], /#2 .*appears 0 times/);
  assert.match(problems[2], /#3 .*tags nobody/);
  assert.match(problems[3], /#4 .*no PRD tab for EPIC 99/);
  assert.match(problems[4], /#5 .*group must be A or B/);
});

test("checkItems on a map without prd.tabs counts the passage in the whole Doc and refuses an item that names an epic", () => {
  const whole = { "": TAB };
  const none = () => undefined;
  const plain = { group: "A", where: "UC_SW_13 BR1", quote: "Crypto takes the price in USDT", comment: "Ví nào trả a?" };
  assert.deepEqual(checkItems([plain], whole, none, "vi", undefined, false), []);
  const problems = checkItems([{ ...plain, quote: "The fee is shown once." }, item({})], whole, none, "vi", undefined, false);
  assert.deepEqual(problems, [
    "#1 UC_SW_13 BR1: the passage to highlight appears 2 times in the latest PRD Doc; it must appear exactly once",
    '#2 EPIC 09 · UC_SW_13 BR1: the map has no prd.tabs, so an item names no epic; leave "epic" out',
  ]);
  assert.deepEqual(checkItems([plain], { "t.9": TAB }, tabOf, "vi"), ['#1 UC_SW_13 BR1: the map splits the PRD into epic tabs; give the item the "epic" of its tab']);
});

test("renderFile numbers group A before group B and escapes text in attributes", () => {
  const html = renderFile({
    title: "UC_SW_13",
    doc: "DOC",
    checkedAt: "08/10 09:30",
    items: [item({ group: "B", where: "B1", comment: 'PM chốt "giữ" rồi, a ghi vào PRD giúp e nha' }), item({ where: "A1" })],
    lang: "vi",
  });
  assert.ok(html.indexOf("A1") < html.indexOf("B1"));
  assert.match(html, /Nhóm A \(1–1\)/);
  assert.match(html, /Nhóm B \(2–2\)/);
  assert.match(html, /data-t="PM chốt &quot;giữ&quot; rồi/);
  assert.match(html, /\(2 cái\)/);
});


test("renderFile writes the page in the chat language it is given", () => {
  const html = renderFile({ title: "UC_CT_04", doc: "DOC", checkedAt: "08/10 09:30", items: [item({ where: "A1" })], lang: "en" });
  assert.match(html, /<html lang=en>/);
  assert.match(html, /Group A \(1–1\)/);
  assert.match(html, /comments to highlight yourself \(1\)/);
  assert.doesNotMatch(html, /Nhóm|bôi đen/);
});

test("a posted item is skipped on the next post and its card shows a ticked box with the comment link", () => {
  const posted = item({ where: "A1", posted: { id: "AAAB1", at: "2026-10-15T05:30:00.000Z" } });
  const open = item({ where: "A2" });
  assert.deepEqual(pendingItems([posted, open]), [open]);
  assert.equal(commentLink("DOC", "AAAB1"), "https://docs.google.com/document/d/DOC/edit?disco=AAAB1");
  const html = renderFile({ title: "t", doc: "DOC", checkedAt: "15/10 12:30", items: [posted, open], lang: "vi" });
  assert.match(html, /<input type=checkbox checked disabled> Đã comment lúc 2026-10-15T05:30:00\.000Z · <a href="https:\/\/docs\.google\.com\/document\/d\/DOC\/edit\?disco=AAAB1">mở comment AAAB1<\/a>/);
  assert.equal((html.match(/<input type=checkbox>/g) ?? []).length, 1);
});

test("an anchored Doc comment refuses before any request or approval when the caller passes no ledger callback", async () => {
  const requests = [];
  const google = { doc: "D", request: async (url) => (requests.push(url), {}) };
  let approved = false;
  await assert.rejects(insertAnchored(google, { tabId: "t.1", startIndex: 1, endIndex: 5 }, "Ví nào trả a?"), /afterWrite/);
  await assert.rejects(anchorComment(google, "t.1", "Crypto", "Ví nào trả a?", () => (approved = true)), /afterWrite/);
  assert.deepEqual(requests, []);
  assert.equal(approved, false);
});

test("a Doc comment whose write went out is saved as posted before the read-back, so a failed read-back never posts it twice", async () => {
  const saved = [];
  const google = {
    doc: "D",
    request: async (url) => {
      if (url.includes(":batchUpdate")) return {};
      throw new Error("GET /drive/v3/files/D/comments timed out after 30 s");
    },
  };
  const items = [item({ where: "A1" }), item({ where: "A2" })];
  const range = { tabId: "t.9", startIndex: 1, endIndex: 5 };
  await assert.rejects(postPending({ google, todo: items, ranges: [range, range], recorded: () => {}, save: () => saved.push(JSON.stringify(items)), say: () => {} }), /timed out/);
  assert.equal(items[0].posted.id, null);
  assert.equal(items[0].posted.readBack, false);
  assert.equal(items[1].posted, undefined);
  assert.ok(saved.length >= 1 && JSON.parse(saved.at(-1))[0].posted.readBack === false);
  assert.deepEqual(pendingItems(items), [items[1]]);
  const html = renderFile({ title: "t", doc: "D", checkedAt: "15/10 12:30", items, lang: "en" });
  assert.doesNotMatch(html, /disco=null/);
});

test("a project whose map has no PRD Google Doc is told so before any Doc comment is checked or posted", () => {
  assert.equal(docOf({ prd: { doc: "1abc", tabs: {} } }), "1abc");
  for (const prd of [undefined, false, { files: ["research/docs/adr"] }]) assert.throws(() => docOf({ prd }), /no PRD Google Doc \(prd\.doc\)/);
});
