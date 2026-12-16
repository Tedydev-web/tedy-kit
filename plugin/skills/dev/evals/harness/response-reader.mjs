import { createHash, randomInt } from "node:crypto";
import { gradeAnswers, responsePrompt } from "./response-eval.mjs";

const questions = [
  ["latency", "Cần kiểm tra bản và API nào trước?", "0.44 /threads", "0.45 /turns", "0.43 /search"],
  ["ci", "Job nào tăng nhiều nhất?", "tests", "build", "e2e"],
  ["flow", "Thành phần nào từ chối yêu cầu?", "gateway", "app", "wallet"],
  ["qa", "Cần chụp thêm ảnh nào?", "Dark", "Light", "Đã đủ ảnh"],
  ["units", "Bản nào nhanh hơn và bao nhiêu?", "B, 250 ms", "A, 250 ms", "B, 950 ms"],
  ["blocked", "Lượng yêu cầu thay đổi thế nào?", "Giảm 20%", "Giảm 80%", "Tăng 20%"],
];

export function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function readerItems(trials) {
  if (trials.length !== 3 || new Set(trials.map(t => t.model)).size !== 1) throw new Error("expected three trials of one model");
  const arms = ["A1", "A2", "B"];
  const byArm = new Map(trials.map(t => [t.arm, t]));
  for (const arm of arms) {
    const t = byArm.get(arm);
    const digest = createHash("sha256").update(responsePrompt(arm)).digest("hex");
    if (!t?.scores || t.reason || t.promptSha256 !== digest || !t.model || t.model.replace(/\[1m\]$/, "") !== t.requestedModel) {
      throw new Error("incomplete or stale trial " + arm);
    }
    gradeAnswers(t.answers);
  }
  const assignments = shuffle([...arms, ...arms]);
  return shuffle(questions).map(([id, question, ...options], i) => {
    const arm = assignments[i];
    const lead = byArm.get(arm).answers.find(row => row.id === id).lead;
    return { id, arm, lead, question, options: [...shuffle(options), "Chưa rõ"], answer: options[0] };
  });
}

export function readerHtml(trials) {
  const items = JSON.stringify(readerItems(trials)).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Đọc và quyết định</title>
<style>
body{margin:1rem auto;padding:0 1rem;max-width:42rem;font:16px/1.6 system-ui;color-scheme:light dark;overflow-wrap:anywhere}
button{display:block;padding:.7rem 1rem;margin:.5rem 0;width:100%;font:inherit;cursor:pointer}
h1{font-size:1.2rem}pre{white-space:pre-wrap}
</style>
<h1>Đọc và quyết định</h1>
<p>Chọn đáp án theo từng câu mở đầu. Nếu thiếu dữ kiện, chọn “Chưa rõ”. Thời gian tính từ lúc hiện câu. Kết quả chỉ hiện trên máy này.</p>
<main aria-live="polite"><button>Bắt đầu</button></main>
<script>
const items=${items}, results=[], main=document.querySelector("main");
function show(tag,text){
  const el=document.createElement(tag);
  el.textContent=text;
  main.append(el);
  return el;
}
function next(){
  main.replaceChildren();
  const item=items[results.length];
  if(!item){
    show("h2","Đúng "+results.filter(r=>r.correct).length+"/"+items.length);
    show("pre",JSON.stringify(results,null,2));
    return;
  }
  const title=show("h2",(results.length+1)+". "+item.question);
  title.tabIndex=-1;
  title.focus();
  show("p",item.lead);
  const start=performance.now();
  for(const option of item.options)show("button",option).onclick=()=>{
    results.push({id:item.id,arm:item.arm,correct:option===item.answer,elapsedMs:Math.round(performance.now()-start)});
    next();
  };
}
main.querySelector("button").onclick=next;
</script></html>`;
}
