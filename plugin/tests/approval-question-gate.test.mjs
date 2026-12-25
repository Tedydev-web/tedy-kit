import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { holdOrAllow, recordActionGrants } from "../lib/action-grant.mjs";
import { unusableApproval } from "../lib/approval-question.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const OPTIONS = ["Merge now (Recommended)", "Hold"];
const ask = (question, options = OPTIONS, session = "s-ask") => ({
  session_id: session,
  tool_name: "AskUserQuestion",
  tool_input: { questions: [{ question, header: "Merge", options: options.map((label) => ({ label, description: "" })) }] },
});
const door = { session_id: "s-ask", cwd: "/tmp", tool_name: "Bash", tool_input: { command: "gh pr merge 1051 --repo org/repo --squash" } };

function staged(now = 1_000) {
  const state = tempDir("tedy-ask-gate-");
  return { state, token: holdOrAllow(door, "merge", { state, now }).token };
}

test("a question whose code the kit never issued goes back to the agent before the user sees it", () => {
  const { state } = staged();
  for (const code of ["7c3e9a21", "merge115", "9f2e7c1", "../staged/x"]) {
    const reason = unusableApproval(ask(`[AP-${code}] Merge PR #1166?`), { state, now: 2_000 });
    assert.ok(reason?.includes(`[AP-${code}]`), code);
    assert.match(reason, /run the command first/i);
    assert.match(reason, /outbox\.mjs stage --cmd/);
    assert.match(reason, /needs no code/);
    const doubt = unusableApproval(ask(`[AP-${code}] Merge PR #1166?`, ["Chưa merge (Recommended)", "Vẫn merge"]), { state, now: 2_000 });
    assert.match(doubt, /do not run it yet/);
    assert.match(doubt, /outbox\.mjs stage --cmd/);
    assert.doesNotMatch(doubt, /run the command first/i);
  }
});

test("an issued code passes, also beside a second question without a code, and an unknown code beside it does not", () => {
  const { state, token } = staged();
  const good = ask(`[AP-${token}] Merge PR #1051?`);
  assert.equal(unusableApproval(good, { state, now: 2_000 }), null);
  const both = structuredClone(good);
  both.tool_input.questions.push({ question: "Which date?", options: [{ label: "Monday" }, { label: "No date" }] });
  assert.equal(unusableApproval(both, { state, now: 2_000 }), null);
  assert.match(unusableApproval(ask(`[AP-${token}] [AP-00000000] Merge both?`), { state, now: 2_000 }), /\[AP-00000000\]/);
  assert.match(unusableApproval(ask(`[AP-a/../AP-${token}] Merge?`), { state, now: 2_000 }), /not a code/);
  assert.match(unusableApproval(ask(`[AP-${token}] Merge?`, ["Merge [AP-00000000]", "Hold"]), { state, now: 2_000 }), /\[AP-00000000\]/);
  assert.match(unusableApproval(ask(`[AP-${token}] Merge PR #1051?`, OPTIONS, "s-other"), { state, now: 2_000 }), /not a code/);
  assert.match(unusableApproval(good, { state, now: 1_000 + 8 * 24 * 3600 * 1000 }), /not a code/);
});

test("a question without a code is never touched", () => {
  const { state } = staged();
  assert.equal(unusableApproval(ask("Hold the release or ship it?", ["Hold (Recommended)", "Ship"]), { state }), null);
  assert.equal(unusableApproval({ tool_name: "AskUserQuestion", tool_input: {} }, { state }), null);
  assert.equal(unusableApproval(ask("What does [AP-<8hex>] mean?"), { state }), null);
});

test("option 1 must read as the approval, and every label the check lets through is counted when it is chosen", () => {
  for (const [label, word] of [
    ["Duyệt và đăng (Recommended)", null],
    ["Merge và giữ nhánh (Recommended)", null],
    ["Approve and keep the branch (Recommended)", null],
    ["(Recommended) Allow on app/dev for 30 min", null],
    ["Sửa như trên (Recommended)", "Sửa"],
    ["Duyệt sửa (Recommended)", "sửa"],
    ["Mở draft PR, ghi chưa chạy app (Recommended)", "chưa"],
    ["Merge, không xoá nhánh (Recommended)", "không"],
    ["Giữ lại (Recommended)", "Giữ"],
    ["Chưa merge (Recommended)", "Chưa"],
    ["Thôi, không merge", "Thôi"],
    ["Để nguyên (Recommended)", "Để"],
    ["**Hold** for now (Recommended)", "Hold"],
    ["Don’t merge", "Don’t"],
    ["Stop here", "Stop"],
    ["(Recommended) Giữ lại", "Giữ"],
    ["Keep the draft", "Keep"],
    ["Wait for CI", "Wait"],
    ["Later", "Later"],
    ["Do not merge", "not"],
    ["Publish the notes", null],
    ["Merge --no-ff (Recommended)", null],
    ["Push feat/edit-profile (Recommended)", null],
    ["Mở draft PR với dòng no-item (Recommended)", null],
    ["Đẩy drop-ship/dev (Recommended)", null],
    ["Đẩy nhánh feat/edit (Recommended)", null],
    ["Merge with --skip (Recommended)", null],
    ["Đừng merge, xem diff trước (Recommended)", "Đừng"],
    ["Tránh merge lúc này (Recommended)", "Tránh"],
    ["Tôi tự merge (Recommended)", "tự"],
    ["Rebase rồi merge sau (Recommended)", "sau"],
    ["Close the PR instead of merging (Recommended)", "instead"],
    ["Tự động merge khi CI xanh (Recommended)", null],
    ["Làm đúng thứ tự này (Recommended)", null],
    ["Sửa/giữ lại", "Sửa"],
    ["Để sau/không merge", "Để"],
  ]) {
    const { state, token } = staged();
    const question = `[AP-${token}] Merge PR #1051?`;
    const input = ask(question, [label, "Để sau"]);
    const reason = unusableApproval(input, { state, now: 2_000 });
    assert.equal(reason === null, word === null, label);
    if (word) assert.ok(reason.includes(`"${word}"`) && reason.includes(`put [AP-${token}] in the label of the option that approves`), reason);
    const minted = recordActionGrants({ ...input, tool_response: { answers: { [question]: label } } }, { state, now: 2_000 });
    assert.deepEqual(minted, word ? [] : [token], label);
  }
});

test("only option 1 approves: no other choice does, whatever it recommends or mentions", () => {
  for (const second of ["Chạy app trước (Recommended)", "Chỉ merge, chưa release", "Chưa release", "Đọc lại release notes trước", "Kiểm tra lại sau 30 phút", "Để PR draft trong phiên này", "Merge và release luôn", "Cho phép merge trong phiên này"]) {
    const { state, token } = staged();
    const question = `[AP-${token}] Merge PR #1051 và release?`;
    const input = ask(question, ["Merge và release (Recommended)", second]);
    assert.equal(unusableApproval(input, { state, now: 2_000 }), null, second);
    assert.deepEqual(recordActionGrants({ ...input, tool_response: { answers: { [question]: second } } }, { state, now: 2_000 }), [], second);
    assert.deepEqual(recordActionGrants({ session_id: "s-ask", tool_input: { questions: [{ question, options: ["Merge và release (Recommended)", second] }] }, agy_result: `A1: ${second}` }, { state, now: 2_000 }), [], second);
  }
});

test("the one option that carries the code is the approval, so advice against the action can stay first", () => {
  for (const options of [
    ["Khoan merge (Recommended)", "Vẫn merge [AP-*]"],
    ["Xem lại diff trước (Recommended)", "[AP-*] Merge luôn", "Đóng PR"],
    ["Merge luôn [AP-*] (Recommended)", "Để sau"],
  ]) {
    const marked = options.findIndex((label) => label.includes("[AP-*]"));
    for (const text of ["[AP-*] Diff không khớp tiêu đề, vẫn merge PR #1051?", "Diff không khớp tiêu đề, vẫn merge PR #1051?"]) {
      for (const [chosen, answered] of options.flatMap((_, index) => [[index, "claude"], [index, "agy"]])) {
        const { state, token } = staged();
        const labels = options.map((label) => label.replace("*", token));
        const input = ask(text.replace("*", token), labels);
        const { question } = input.tool_input.questions[0];
        assert.equal(unusableApproval(input, { state, now: 2_000 }), null, question);
        const reply = answered === "agy" ? { agy_result: `A1: ${labels[chosen]}` } : { tool_response: { answers: { [question]: labels[chosen] } } };
        assert.deepEqual(recordActionGrants({ ...input, ...reply }, { state, now: 2_000 }), chosen === marked ? [token] : [], `${answered}: ${labels[chosen]}`);
      }
    }
  }
  const { state, token } = staged();
  assert.match(unusableApproval(ask("Merge PR #1051?", ["Merge (Recommended)", `[AP-${token}] Giữ lại`]), { state, now: 2_000 }), /Giữ lại" carries \[AP-[0-9a-f]{8}\], but its word "Giữ"/);
  const both = ask("Merge PR #1051?", [`Merge [AP-${token}]`, `Chỉ ready #1051 [AP-${token}]`]);
  assert.equal(unusableApproval(both, { state, now: 2_000 }), null);
  for (const reply of [{ tool_response: { answers: { "Merge PR #1051?": `Chỉ ready #1051 [AP-${token}]` } } }, { agy_result: `A1: Chỉ ready #1051 [AP-${token}]` }]) assert.deepEqual(recordActionGrants({ ...both, ...reply }, { state, now: 2_000 }), []);
  const each = ask("Merge PR #1051?", [`Giữ lại [AP-${token}]`, `Merge luôn [AP-${token}]`]);
  assert.equal(unusableApproval(each, { state, now: 2_000 }), null);
  assert.deepEqual(recordActionGrants({ ...each, tool_response: { answers: { "Merge PR #1051?": `Giữ lại [AP-${token}]` } } }, { state, now: 2_000 }), []);
  const doubt = ask(`[AP-${token}] Merge PR #1051?`, ["Khoan", `Merge [AP-${token}]`, `Chỉ ready #1051 [AP-${token}]`]);
  assert.equal(unusableApproval(doubt, { state, now: 2_000 }), null);
  const { question } = doubt.tool_input.questions[0];
  const alone = ask(question, [`Merge [AP-${token}]`]);
  assert.deepEqual(recordActionGrants({ ...alone, tool_response: { answers: { [question]: `Merge [AP-${token}]` } } }, { state, now: 2_000 }), []);
  for (const [index, minted] of [[0, []], [2, []], [1, [token]]]) assert.deepEqual(recordActionGrants({ ...doubt, tool_response: { answers: { [question]: doubt.tool_input.questions[0].options[index].label } } }, { state, now: 2_000 }), minted);
});

const answers = (input, label) => [{ tool_response: { answers: { [input.tool_input.questions[0].question]: label } } }, { agy_result: `A1: ${label}` }];
const PLACE = /put each code in the label of every option that approves its command/;

function two() {
  const { state, token } = staged();
  const other = holdOrAllow({ ...door, tool_input: { command: "gh pr ready 1052 --repo org/repo" } }, "ready", { state, now: 1_000 }).token;
  return { state, first: token, other };
}

test("an option releases the codes in its own label and no other", () => {
  const labels = ["Làm cả hai [AP-1] [AP-2] (Recommended)", "Chỉ merge #1051 [AP-1]", "Để sau"];
  for (const [text, options, chosen, released] of [
    ["Merge #1051 và ready #1052?", labels, 0, ["1", "2"]],
    ["Merge #1051 và ready #1052?", labels, 1, ["1"]],
    ["Merge #1051 và ready #1052?", labels, 2, []],
    ["Chọn PR", ["Merge #1051 [AP-1]", "Ready #1052 [AP-2]", "Để sau"], 1, ["2"]],
    ["[AP-1] [AP-2] Merge #1051 rồi ready #1052?", ["Merge và ready (Recommended)", "Để sau"], 0, ["1", "2"]],
    ["[AP-1] [AP-2] Merge #1051 rồi ready #1052?", labels, 1, ["1"]],
  ]) {
    for (const shape of [0, 1]) {
      const { state, first, other } = two();
      const fill = (value) => value.replaceAll("AP-1]", `AP-${first}]`).replaceAll("AP-2]", `AP-${other}]`);
      const input = ask(fill(text), options.map(fill));
      assert.equal(unusableApproval(input, { state, now: 2_000 }), null, options.join(" / "));
      const minted = recordActionGrants({ ...input, ...answers(input, fill(options[chosen]))[shape] }, { state, now: 2_000 });
      assert.deepEqual(minted.sort(), released.map((name) => (name === "1" ? first : other)).sort(), options[chosen]);
    }
  }
  const { state, first, other } = two();
  const mixed = ask(`[AP-${first}] Merge #1051?`, ["Merge #1051 (Recommended)", `Chỉ ready #1052 [AP-${other}]`]);
  assert.match(unusableApproval(mixed, { state, now: 2_000 }), PLACE);
  assert.deepEqual(recordActionGrants({ ...mixed, ...answers(mixed, `Chỉ ready #1052 [AP-${other}]`)[0] }, { state, now: 2_000 }), [other]);
});

test("a code no option would release, or that more than one option could, is sent back to be put in the labels", () => {
  const { state, first: token, other } = two();
  const refused = (question, labels, marks = {}) => {
    const input = ask(question, labels);
    Object.assign(input.tool_input.questions[0], marks);
    return unusableApproval(input, { state, now: 2_000 });
  };
  assert.match(refused(`[AP-${token}] Merge which?`, ["PR #1051", "PR #1052"], { multiSelect: true }), PLACE);
  assert.match(refused(`[AP-${token}] Merge which?`, ["Không PR nào", "PR #1052"], { multiSelect: true }), PLACE);
  assert.match(refused("[AP-7c3e9a21] Merge which?", ["PR #1051", "PR #1052"], { multiSelect: true }), /run the command first/i);
  assert.match(refused(`[AP-${token}] Merge #1051?`, ["Xem lại diff trước (Recommended)", "Merge luôn", "Cho phép 30 phút"]), PLACE);
  assert.match(refused(`[AP-${token}] Merge #1051?`, ["Giữ lại (Recommended)", "Cho phép 30 phút"]), /"Giữ"/);
  assert.match(refused(`[AP-${token}] [AP-${other}] Merge #1051 rồi ready #1052?`, ["Làm cả hai (Recommended)", "Chỉ merge", "Để sau"]), PLACE);
  assert.match(refused(`[AP-${token}] [AP-${other}] Merge #1051 rồi ready #1052?`, [`Làm cả hai [AP-${token}]`, "Để sau"]), PLACE);
  for (const labels of [["Merge #1051 (Recommended)", "Để sau"], ["Merge cả hai (Recommended)", "Cho phép 30 phút", "Giữ lại"]]) assert.equal(refused(`[AP-${token}] [AP-${other}] Merge #1051 rồi ready #1052?`, labels), null, labels[1]);
  assert.equal(refused("Merge which?", [`PR #1051 [AP-${token}]`, "None"], { multiSelect: true }), null);
  assert.equal(refused("Merge which?", [`PR #1051 [AP-${token}]`, `PR #1052 [AP-${other}]`, "None"]), null);
  const several = ask(`[AP-${token}] Merge which?`, [`PR #1051 [AP-${token}]`, "Cho phép 30 phút", `PR #1052 [AP-${other}]`]);
  several.tool_input.questions[0].multiSelect = true;
  const { question } = several.tool_input.questions[0];
  assert.deepEqual(recordActionGrants({ ...several, tool_response: { answers: { [question]: "Cho phép 30 phút" } } }, { state, now: 2_000 }), []);
  assert.deepEqual(recordActionGrants({ ...several, tool_response: { answers: { [question]: `PR #1051 [AP-${token}], PR #1052 [AP-${other}]` } } }, { state, now: 2_000 }), [token, other]);
  const twice = two();
  const same = ask("Merge which?", [`PR #1051 [AP-${twice.first}]`, `PR #1051 và xoá nhánh [AP-${twice.first}]`, "None"]);
  same.tool_input.questions[0].multiSelect = true;
  assert.deepEqual(recordActionGrants({ ...same, tool_response: { answers: { "Merge which?": `PR #1051 và xoá nhánh [AP-${twice.first}]` } } }, { state: twice.state, now: 2_000 }), [twice.first]);
});

test("advice to look first does not approve the action a later option names", () => {
  for (const [labels, approves] of [
    [["Xem lại diff trước (Recommended)", "Merge luôn"], false],
    [["Chạy app trước (Recommended)", "Merge PR #1051", "Đóng PR"], false],
    [["Read the thread first", "Release it"], false],
    [["Xem lại diff trước khi merge (Recommended)", "Merge luôn"], false],
    [["Đọc release notes trước (Recommended)", "Release luôn"], false],
    [["Xem diff trước (Recommended)", "Làm luôn"], false],
    [["Xem diff trước (Recommended)", "Đồng ý"], false],
    [["Đọc lại diff (Recommended)", "Squash luôn"], false],
    [["Chỉ review (Recommended)", "Ship it"], false],
    [["Chạy lại tester trước (Recommended)", "Để sau"], false],
    [["Review the diff first (Recommended)", "Cancel"], false],
    [["Anh review rồi merge (Recommended)", "Em merge"], false],
    [["Mở PR trên web (Recommended)", "Đồng ý"], false],
    [["Gỡ conflict trước khi merge (Recommended)", "Merge luôn"], false],
    [["Cập nhật release notes (Recommended)", "Merge luôn"], false],
    [["Mở draft PR ngay (Recommended)", "Chạy lại tester trước"], true],
    [["Mở draft PR (Recommended)", "Chưa merge gì cả"], true],
    [["Làm đúng thứ tự này (Recommended)", "Chỉ merge #1051"], true],
    [["Duyệt cả hai (Recommended)", "Merge luôn, khỏi hỏi"], true],
    [["Chạy lệnh này (Recommended)", "Cho phép push 30 phút trên app/dev", "Giữ lại"], true],
    [["Tạo task (Recommended)", "Tạo Bug"], true],
  ]) {
    for (const shape of [0, 1]) {
      const { state, token } = staged();
      const input = ask(`[AP-${token}] PR #1051 đã xanh. Merge?`, labels);
      const reason = unusableApproval(input, { state, now: 2_000 });
      if (approves) assert.equal(reason, null, labels[0]);
      else assert.match(reason, PLACE, labels[0]);
      assert.deepEqual(recordActionGrants({ ...input, ...answers(input, labels[0])[shape] }, { state, now: 2_000 }), approves ? [token] : [], labels[0]);
    }
    const unknown = unusableApproval(ask("[AP-7c3e9a21] Merge?", labels), { state: staged().state, now: 2_000 });
    if (approves) assert.match(unknown, /run the command first/i);
    else assert.match(unknown, /Option 1 does not approve the action, so do not run it yet/);
  }
});

test("the dispatcher refuses the question with the reason and lets a plain one pass", async () => {
  const refused = await dispatchPreToolUse({ ...ask("[AP-7c3e9a21] Merge PR #1166?"), cwd: "/tmp" });
  assert.equal(refused.kind, "deny");
  assert.match(refused.reason, /\[AP-7c3e9a21\] is not a code/);
  assert.equal((await dispatchPreToolUse({ ...ask("Which date?", ["Monday", "Tuesday"]), cwd: "/tmp" })).kind, "pass");
});
