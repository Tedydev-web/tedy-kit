import { replyContent, replyStyles } from "../../../../lib/studio-reply.mjs";
import { escapeHtml } from "../../../../lib/studio-render.mjs";
import { shuffle } from "./response-reader.mjs";

const tasks = [
  ["travel", "Tuyến nào giảm nhiều phút nhất?", "B", { type: "compare", title: "Lịch tàu", series: ["Cũ","Mới"], unit: "phút", rows: [["A",40,38],["B",55,42],["C",30,25]] }],
  ["water", "Vườn nào dùng nhiều nước nhất vào tháng 5?", "Nam", { type: "compare", title: "Nước tưới", series: ["Tháng 5","Tháng 6"], unit: "lít", rows: [["Nam",65,41],["Bắc",46,79],["Tây",55,53]] }],
  ["power", "Thiết bị nào đang chờ linh kiện?", "Quạt", { type: "status", title: "Bảo trì", rows: [["Đèn","Đã sửa","Đã thay dây"],["Loa","Đang kiểm tra","Cần đo lại"],["Quạt","Đang chờ","Cần thêm linh kiện"]] }],
  ["show", "Phần nào còn thiếu người phụ trách?", "Âm thanh", { type: "status", title: "Buổi diễn", rows: [["Vé","Đã phân công","Tổ A"],["Âm thanh","Chờ phân công","Chưa có người"],["Ánh sáng","Chưa chạy","Tổ B"]] }],
  ["books", "Ngày nào có lượt trả sách cao nhất?", "Thứ Tư", { type: "trend", title: "Trả sách", unit: "lượt", rows: [["Thứ Hai",23],["Thứ Ba",18],["Thứ Tư",27],["Thứ Năm",25]] }],
  ["weather", "Ngày nào có ít mưa nhất?", "Thứ Ba", { type: "trend", title: "Lượng mưa", unit: "mm", rows: [["Thứ Hai",10],["Thứ Ba",6],["Thứ Tư",9],["Thứ Năm",11]] }],
];

export function viewItems() {
  const order = [0, 2, 4].flatMap(i => shuffle(tasks.slice(i, i + 2)).map(([id, question, answer, block], j) => {
    const data = block.type === "status" ? block : { ...block, source: "Ví dụ giả lập" };
    const { html, plain } = replyContent({ lead: question, blocks: [data] });
    const visual = j === 0;
    const content = visual ? html : `<pre>${escapeHtml(plain)}</pre>`;
    return { id, visual, question, content, answer, options: [...shuffle(block.rows.map(r => r[0])), "Chưa rõ"] };
  }));
  return shuffle(order);
}

function exercise(items) {
  const main = document.querySelector("main");
  const results = [];
  function next() {
    main.replaceChildren();
    const pos = results.length;
    const item = items[pos];
    if (!item) {
      for (const visual of [false,true]) {
        const rows = results.filter(r => r.visual === visual);
        const times = rows.filter(r => r.correct).map(r => r.ms).sort((a,b) => a-b);
        const n = times.length;
        const median = n ? Math.round((times[Math.floor(n/2)]+times[Math.floor((n-1)/2)])/2) + " ms" : "chưa có";
        const p = document.createElement("p");
        p.textContent = (visual ? "Trực quan" : "Văn bản") + " · " + n + "/" + rows.length + " đúng · Trung vị thời gian câu đúng " + median;
        main.append(p);
      }
      const detail = document.createElement("pre");
      detail.textContent = JSON.stringify(results,null,2);
      main.append("Mỗi kiểu có đề khác nhau. Một lượt không đủ để kết luận.", detail);
      main.focus();
      return;
    }
    main.append("Câu " + (pos+1) + "/" + items.length, document.getElementById(item.id).content.cloneNode(true));
    for (const option of item.options) {
      const button = document.createElement("button");
      button.textContent = option;
      button.onclick = () => {
        if (pos !== results.length) return;
        results.push({ id: item.id, visual: item.visual, correct: option === item.answer, option, answer: item.answer, ms: Math.round(performance.now()-start) });
        next();
      };
      main.append(button);
    }
    main.focus();
    const start = performance.now();
  }
  main.querySelector("button").onclick = next;
}

export function viewReaderHtml() {
  const items = viewItems();
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Thử đọc sáu tình huống</title><style>${replyStyles()}
main{max-width:46rem;margin:auto}pre{white-space:pre-wrap;font:inherit}button{display:block;width:100%;text-align:left}
</style></head><body>
<main tabindex="-1" aria-live="polite">Sáu tình huống giả lập. Chọn theo dữ liệu trên màn hình. Thời gian tính từ lúc hiện từng câu. Kết quả chỉ nằm trong trang và mất khi tải lại.<button>Bắt đầu</button></main>
${items.map(item => `<template id="${item.id}">${item.content}</template>`).join("")}
<script>(${exercise})(${JSON.stringify(items.map(({content, ...rest}) => rest)).replaceAll("<","\\u003c")})</script></body></html>`;
}
