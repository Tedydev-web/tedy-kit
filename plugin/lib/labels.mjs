import { pathToFileURL } from "node:url";
import { loadConfig } from "./profile-config.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

export const LABELS = {
  en: {
    "next.header": "Next step",
    "next.stop": "Stop here",
    "run.header": "Run PR code",
    "run.lint": "Typecheck and lint only",
    "run.all": "Typecheck, lint and tests",
    "run.none": "Run nothing",
    "replies.header": "Check replies",
    "rebut.header": "What to fix",
    "rebut.none": "Fix nothing",
    "rebut.claim": "Review says",
    "rebut.verdict": "Verdict",
    "rebut.evidence": "Evidence",
    "rebut.proposal": "Proposal",
    "rebut.right": "Right",
    "rebut.wrong": "Wrong",
    "rebut.partly": "Partly right",
    "evidence.seen": "seen",
    "evidence.derived": "derived",
    "evidence.guess": "guess",
    "match.ok": "match",
    "match.diff": "mismatch",
    "match.nosource": "no source",
    "wp.none": "no task",
    "setup.found": "already checked: …",
    "setup.skip": "Skip",
    "profile.header": "Profile",
    "profile.create": "Create it here (Recommended)",
    "profile.elsewhere": "Another folder",
    "profile.stop": "Not now",
    "conventions.header": "Team rules",
    "conventions.noComments": "No code comments",
    "conventions.draftPrOnly": "Draft PRs only",
    "conventions.none": "Neither",
    "readiness.ready": "ready",
    "readiness.thin": "thin",
    "readiness.missing": "not ready",
    "doc.pageTitle": "{title} — PRD comments to highlight",
    "doc.heading": "{title} — comments to highlight yourself ({count})",
    "doc.note": "Checked at {checkedAt} against the PRD downloaded at that moment: every passage to highlight appears in the PRD exactly once. Group A ({rangeA}): new questions. Group B ({rangeB}): answered in a comment but not yet written in the PRD, or the PRD contradicts itself.",
    "doc.groupA": "Group A — new questions",
    "doc.groupB": "Group B — answered in a comment but not yet written in the PRD, or the PRD contradicts itself",
    "doc.none": "none",
    "doc.howTo": "How to",
    "doc.step1": "Open the PRD: docs.google.com/document/d/{doc}.",
    "doc.step2": "For each card: press Copy on the yellow box → Ctrl+F in the Doc → paste → Enter to jump to the passage.",
    "doc.step3": "Highlight exactly the passage found (a full sentence is enough, not the whole paragraph).",
    "doc.step4": "Ctrl+Alt+M (or the Comment button) → press Copy on the green box → paste → Comment. Tag nobody.",
    "doc.step5": "Tick \"Commented\" to mark it.",
    "doc.cardFind": "1. Ctrl+F, paste this, highlight exactly the passage found",
    "doc.cardComment": "2. Comment ▸ paste this",
    "doc.done": "Commented",
    "doc.postedAt": "Commented at {at}",
    "doc.openComment": "open comment {id}",
    "doc.copy": "Copy",
    "doc.copied": "Copied",
    "doc.locale": "en-GB",
    "batch.summary": "Publish {count} items under your name: {items}",
  },
  vi: {
    "next.header": "Bước tiếp",
    "next.stop": "Dừng ở đây",
    "run.header": "Chạy code PR",
    "run.lint": "Chỉ typecheck và lint",
    "run.all": "Typecheck, lint và test",
    "run.none": "Không chạy gì",
    "replies.header": "Kiểm reply",
    "rebut.header": "Sửa gì",
    "rebut.none": "Không sửa gì",
    "rebut.claim": "Review nói",
    "rebut.verdict": "Kết luận",
    "rebut.evidence": "Bằng chứng",
    "rebut.proposal": "Đề xuất",
    "rebut.right": "Đúng",
    "rebut.wrong": "Sai",
    "rebut.partly": "Đúng một phần",
    "evidence.seen": "đọc thấy",
    "evidence.derived": "suy ra",
    "evidence.guess": "đoán",
    "match.ok": "khớp",
    "match.diff": "lệch",
    "match.nosource": "thiếu nguồn",
    "wp.none": "thiếu task",
    "setup.found": "đã tự tìm: …",
    "setup.skip": "bỏ qua",
    "profile.header": "Hồ sơ",
    "profile.create": "Tạo ở đây (Recommended)",
    "profile.elsewhere": "Thư mục khác",
    "profile.stop": "Chưa tạo",
    "conventions.header": "Quy ước đội",
    "conventions.noComments": "Code không comment",
    "conventions.draftPrOnly": "Chỉ mở PR draft",
    "conventions.none": "Không cái nào",
    "readiness.ready": "đủ",
    "readiness.thin": "mỏng",
    "readiness.missing": "thiếu nặng",
    "doc.pageTitle": "{title} — comment PRD chờ bôi đen",
    "doc.heading": "{title} — comment cần tự bôi đen ({count} cái)",
    "doc.note": "Kiểm lúc {checkedAt} trên PRD tải về ngay lúc đó: mọi đoạn bôi đen có trong PRD đúng 1 lần. Nhóm A ({rangeA}): câu hỏi mới. Nhóm B ({rangeB}): PM đã trả lời trong comment nhưng PRD chưa ghi, hoặc PRD tự mâu thuẫn.",
    "doc.groupA": "Nhóm A — câu hỏi mới",
    "doc.groupB": "Nhóm B — PM đã trả lời trong comment nhưng PRD chưa ghi, hoặc PRD tự mâu thuẫn",
    "doc.none": "không có",
    "doc.howTo": "Cách làm",
    "doc.step1": "Mở PRD: docs.google.com/document/d/{doc}.",
    "doc.step2": "Với từng thẻ: bấm Copy ở ô vàng → Ctrl+F trong Doc → dán → Enter để nhảy tới đoạn đó.",
    "doc.step3": "Bôi đen đúng đoạn vừa tìm (đủ câu là được, không cần hết đoạn văn).",
    "doc.step4": "Ctrl+Alt+M (hoặc nút Comment) → bấm Copy ở ô xanh → dán → Comment. Không tag ai.",
    "doc.step5": "Tick \"Đã comment\" để đánh dấu.",
    "doc.cardFind": "1. Ctrl+F dán đoạn này, bôi đen đúng đoạn tìm thấy",
    "doc.cardComment": "2. Comment ▸ dán nội dung",
    "doc.done": "Đã comment",
    "doc.postedAt": "Đã comment lúc {at}",
    "doc.openComment": "mở comment {id}",
    "doc.copy": "Copy",
    "doc.copied": "Đã copy",
    "doc.locale": "vi-VN",
    "batch.summary": "Đăng {count} mục dưới tên anh: {items}",
  },
};

export const labels = (lang) => ({ ...LABELS.en, ...(LABELS[lang] ?? {}) });

export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));

export const chatLanguage = () => loadConfig().language.chat;

function main([asked]) {
  const lang = asked ?? chatLanguage();
  const pack = labels(lang);
  const rows = Object.entries(pack).filter(([key]) => !key.startsWith("doc."));
  process.stdout.write(`language: ${LABELS[lang] ? lang : `${lang} (no pack; English shown)`}\n\n| Key | Label |\n|---|---|\n${rows.map(([key, text]) => `| \`${key}\` | ${text} |`).join("\n")}\n`);
  return 0;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
