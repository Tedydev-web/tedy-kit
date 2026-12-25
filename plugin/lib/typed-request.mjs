const phrases = (...lines) => lines.join("|").split("|").sort((left, right) => right.length - left.length).join("|").replaceAll(" ", "\\s+");
const START = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";
const shape = (source) => new RegExp(`\\s*(?:${source})`, "uy");
const anyOf = (...lines) => shape(`(?:${phrases(...lines)})${END}`);

const MARK = "[!;,.+&]";
const BREAK = `(?:\\n|→|[-=]>|(?<=\\S[^\\S\\n]+)[-–—](?=\\s)|${MARK})`;
const CLAUSE_END = `(?=\\s*(?:$|${BREAK}))`;
const AND = `(?:và|and)${END}`;
const THEN = `(?:${phrases("rồi|rồi thì|xong|xong rồi|xong thì|sau đó|sau đó thì|then|and then|after that|and after that|afterwards")})${END}`;
const NUMBER = "#?v?\\d+(?:\\.\\d+)*(?:-(?:dev|alpha|beta|rc)\\d*)?";
const runOf = (list) => new RegExp(`(?:\\s+(?:${AND}\\s+)?(?:${list}|${NUMBER})${END})*`, "uy");

const FOR_ME = phrases("giúp|giúp anh|giúp tôi|giúp mình|giùm|giùm anh|giùm tôi|dùm|dùm anh|dùm tôi|hộ|hộ anh|hộ tôi|cho anh|cho tôi|cho mình|cho em");
const THINGS = `${FOR_ME}|${phrases(
  "nhánh|branch|branches|worktree|worktrees|task|tasks|việc|thẻ|ticket|tickets|issue|issues|status|trạng thái|thread|threads|comment|comments|bình luận|docs|doc|tài liệu|changelog|release|note|notes|ghi chú|link",
  "báo cáo|tag|tags|version|phiên bản|bản|pr|prs|adr|main|master|dev|develop|staging|prod|production|local|locally|remote|origin|repo|npm|ci|lint|linter|test|tests|build|title|tiêu đề|body|mô tả|description|commit|code|diff|spec|plan|phase",
  "các|những|từng|cái|con|mấy|hết|cả|luôn|đi|nhé|nha|này|đó|cũ|mới|lại|tiếp|tiếp theo|còn lại|lần cuối|về|lên|vào|trên|tương ứng|liên quan|nếu có|nếu cần|của nó",
  "the|a|an|it|its|that|this|all|linked|related|old|new|merged|next|for me|on|to|in|of|from|back|up|too|again|after|afterwards|if any|if needed|one more time",
)}`;
const LEAD = shape(`(?:(?:${phrases("em|bạn|nhớ|đừng quên|don't forget to|remember to|giúp|giúp anh|giúp tôi|cứ|hãy|tiện thể|please|pls|also|cũng|tiếp tục")})\\s+){0,3}`);
const DO = [
  [anyOf("resolve|fix|sửa|vá|gỡ"), runOf(`${THINGS}|${phrases("lỗi|bug|bugs|conflict|conflicts|error|errors|typo")}`)],
  [anyOf("rebase|squash|commit|push|đẩy|pull|kéo|sync|đồng bộ|bump|tag|update|cập nhật|đổi|chuyển|move|xoá|xóa|dọn|delete|remove|clean|clean up|close|đóng|mở|open|reopen|tạo|create|thêm|add|viết|write|ghi|deploy|release|phát hành|publish|ship"), runOf(THINGS)],
  [shape(`(?:(?:merge|gộp|(?:mark\\s+)?ready)\\s+(?:pr\\s+)?${NUMBER}|ready)${END}`), runOf("đi|luôn")],
];
const TELL = [[anyOf("báo|báo cáo|thông báo|nhắn|gửi|đăng|ping|tell|send|post|announce|let me know|let us know"), runOf(phrases("anh|tôi|mình|me|us|lại|cho|team|nhóm|kênh|chung|channel|the|in|on|to|with|trong|vào|lên|qua|link|notes|status|hash|sha|commit|kết quả|nhé|nha|luôn|khi xong|sau khi xong|when done|when it's done|when it's merged"))]];
const LOOK = [[anyOf("xem|xem lại|đọc|đọc lại|check|kiểm tra|review|verify|look at|chạy|chạy lại|run|rerun|test|xét|lint|format|build|bắt đầu|làm|làm tiếp|start|start on|continue"), runOf(THINGS)]];
const FIRST = [...DO, ...LOOK], BESIDE = [...DO, ...TELL], NEXT = [...BESIDE, ...LOOK];

const SEEN = `(?:${phrases("duyệt|đồng ý|approve|review|check|test|đọc|xem")})(?:\\s+(?:${phrases("diff|code|changelog|notes|pr|nó|kỹ|hết|lại|xong|đủ|qua|cả|tay")}))*`;
const I = "(?:anh|em|tôi|tui|mình|qa|tester|reviewer|team|i|we|i['’]ve|we['’]ve|i\\s+have)";
const APPROVED = `(?:(?:${I}\\s+)?(?:đã\\s+${SEEN}(?:\\s+rồi)?|${SEEN}\\s+rồi|(?:already\\s+)?(?:approved|reviewed|checked|tested)))(?:\\s+(?:${phrases("the|it|this|diff|code|changelog|pr|already|myself|everything")}))*(?:\\s+(?:${phrases("hồi sáng|hồi chiều|hôm qua|tối qua|sáng nay|từ sáng|từ chiều|yesterday|last night|this morning")}))?`;
const CHECKS = "(?:the\\s+)?(?:ci|checks?|tests?|builds?|pipeline)(?:\\s+(?:(?:của|trên|on)\\s+)?(?:main|dev|pr))?";
const GREEN = `(?:${CHECKS}|main)\\s+(?:(?:đã|đều|is|are|all)\\s+)*(?:xanh|green|pass|passed|ổn)(?:\\s+(?:${phrases("hết|rồi|xong|cả|now|on main|trên main")}))*`;
const OTHER = `(?:(?:còn|riêng)\\s+)?(?:(?:(?:đã|vừa|đừng|khoan|chưa|không|ko|don['’]?t|do\\s+not|not)\\s+)?(?:merged?|gộp|ready|đụng|động|touch)\\s+(?:(?:cái|con|vào|tới|prs?)\\s+)*#?\\d+|(?:(?:cái|con|prs?)\\s+)*#?\\d+\\s+(?:thì\\s+)?(?:${phrases("khoan|khoan đã|để sau|để đó|chưa|chờ|đợi|sau|later|can wait|on hold|not yet")}))(?:\\s+(?:nhé|nha|em|đi))*`;
const FACT = `(?:${APPROVED}|${GREEN}|${OTHER}|${phrases("ổn rồi|duyệt rồi|lgtm|looks good|looks good to me")})${CLAUSE_END}`;

const LINK = `[,+&]*\\s*(?:${THEN}|${AND})`;
const LINKED = shape(LINK);
const LISTED = shape(`,(?=[^\\n]*${START}(?:${THEN}|${AND})\\s*$)`);
const WAITED = shape(`(?:(?:chờ|đợi|wait\\s+for)\\s+(?:${GREEN}|${CHECKS})|${GREEN})\\s*${LINK}`);
const GREETING = shape(`(?:${FACT}|(?:${phrases("tốt|chuẩn|đúng rồi|được rồi|đc rồi|xong rồi|great|perfect|nice|good|cool|alright|sure|done|all good|ship it|thanks|cảm ơn|cảm ơn em")})${CLAUSE_END})\\s*${BREAK}`);
const OPENER = shape(`(?:${phrases("ok|oke|okay|chốt|go|do it|làm đi|làm luôn")})\\s*:|(?:${phrases(
  "em|em ơi|bạn|bạn ơi|ok|oke|okie|okay|rồi|then|ừ|ừm|ờ|uh|vâng|dạ|cho|cho phép|duyệt|đồng ý|chốt|yes|yep|yeah|yup|hey|so|hãy|cứ|giúp|giúp anh|giúp tôi|giúp mình|nhờ em|phiền em|làm ơn|please|pls|plz|kindly",
  "just|let's|lets|let’s|go|go ahead|go ahead and|go for it|feel free to|you can|you may|need you to|want you to|i need you to|i want you to|giờ|giờ thì|bây giờ|now|tiếp|tiếp tục|vậy|vậy thì|thế|thế thì",
  "bấm|nhấn|chạy|chạy lệnh|làm|làm đi|làm luôn|làm luôn đi|do it|tiến hành|thực hiện|run|execute|cut|cut the|cut a|do|do the|do a|ship|ship the|squash|squash and|rebase and|gh pr|mark",
)})${END}`);

const IN_ORDER = shape(`(?:${THEN}[^\\S\\n]+(?=\\S)){1,2}|(?:${phrases("sau đó|after that|and after that|afterwards")}),[^\\S\\n]*(?=\\S)`);
const ALONGSIDE = new RegExp(`[^\\S\\n]*(?:${MARK}[^\\S\\n]*)+(?:${AND}\\s+)?|\\s*${AND}\\s+`, "uy");
const NEWS = shape(`(?:${BREAK}|(?:vì|because)${END})\\s*${FACT}|(?:nhưng|mà|but)\\s+${OTHER}${CLAUSE_END}`);
const METHOD = "(?:(?:bằng|theo|(?:theo\\s+)?kiểu|dạng|cách|(?:nhớ\\s+)?dùng|using|via|with|as|by)\\s+)?(?:(?:a|the)\\s+)?(?:squash|rebase|merge\\s+commit)(?:\\s+(?:and\\s+merge|merge|commit|option|mode))?";
const PLACE = "(?:vào|vô|sang|lên|into|onto|to)\\s+(?:nhánh\\s+)?(?:main|master|npm)(?:\\s+branch)?";
const ASIDE = shape(`--(?:squash|rebase|merge|delete-branch|auto|yes|fix|comment)|-[dsrmy]|\\(\\s*${METHOD}\\s*\\)|(?:${METHOD}|${PLACE}|${FOR_ME}|${phrases(
  "em|em ơi|bạn|bạn ơi|nhé|nhá|nha|nhe|luôn|ngay|ngay lập tức|liền|lẹ|gấp|nhanh|như thường lệ|như mọi khi|như đã bàn|như đã nói|như đã thống nhất|như lần trước|theo plan|theo kế hoạch|đang vội|đang gấp|cảm ơn|cám ơn",
  "không cần hỏi|không cần hỏi lại|ko cần hỏi|ko cần hỏi lại|khỏi hỏi|khỏi hỏi lại|khỏi cần hỏi|đừng hỏi|đừng hỏi lại|without asking|no need to ask|don't ask",
  "now|right now|right away|asap|immediately|please|pls|plz|thanks|thank you|thx|for me|as usual|as planned|as discussed|as agreed",
)})${END}|(?<!${BREAK}\\s*)(?:${phrases("đi|nè|nghen|hen|ạ|đê|đó|này|nào|với|thôi|cái|nữa|nốt|hết|lại|tiếp|giờ|bây giờ|cho rồi|cho xong|cho nhanh|again|too|as well")})${END}`);
const PAUSE = shape(BREAK);

const numbersOf = (text) => text.match(/(?!0\d)\d+(?:\.\d+)*/g) ?? [];

function past(piece, text, from) {
  piece.lastIndex = from;
  return piece.test(text) ? piece.lastIndex : 0;
}

function step(text, from, verbs) {
  const start = past(LEAD, text, from) || from;
  for (const [verb, things] of verbs) {
    const said = past(verb, text, start);
    if (said) return past(things, text, said) || said;
  }
  return 0;
}

function pieceBefore(text, from) {
  const work = step(text, from, FIRST);
  return (work && (past(LINKED, text, work) || past(LISTED, text, work))) || past(WAITED, text, from) || past(GREETING, text, from) || past(OPENER, text, from) || past(PAUSE, text, from);
}

function pieceAfter(text, from) {
  const next = past(IN_ORDER, text, from), beside = past(ALONGSIDE, text, from);
  return (next && step(text, next, NEXT)) || (beside && step(text, beside, BESIDE))
    || past(NEWS, text, from) || past(ASIDE, text, from) || past(PAUSE, text, from);
}

function madeOf(text, from, pieceAt) {
  let at = from;
  while (at < text.trimEnd().length) {
    at = pieceAt(text, at);
    if (!at) return false;
  }
  return true;
}

export function asksNow(said, start, end) {
  if (said.length - (end - start) > 400) return false;
  const text = said.toLowerCase();
  const before = text.slice(0, start), after = text.slice(end), asked = numbersOf(text.slice(start, end));
  const repeated = numbersOf(`${before} ${after}`).some((number) => asked.includes(number));
  return !repeated && madeOf(before, 0, pieceBefore) && madeOf(text, end, pieceAfter);
}
