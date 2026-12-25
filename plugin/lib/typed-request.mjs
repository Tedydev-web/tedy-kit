const phrases = (...lines) => lines.join("|").split("|").sort((left, right) => right.length - left.length).join("|").replaceAll(" ", "\\s+");
const START = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";
const leading = (list) => new RegExp(`^\\s*(?:${list})${END}`, "iu");
const within = (list) => new RegExp(`${START}(?:${list})${END}`, "iu");

const SENTENCE_END = /[\n!?;]|\.(?!\d)/;
const STEP_MARK = /[,+&→…]|[-=]>|\s[-–—]\s/u;
const PAUSE = /[\n!;,+&→…():]|\.(?!\d)|[-=]>|\s[-–—]\s/u;
const BULLET = /^\s*(?:[-*•+]|\d{1,2}[.)])\s+/;
const STEP_WORD = new RegExp(`${START}(?:${phrases("rồi|và|xong|thì|sau đó|nhưng|then|and|but|so")})${END}`, "iu");

const OPENER = leading(phrases(
  "em|em ơi|bạn|bạn ơi|mình|ok|oke|okie|okay|ừ|ừm|ờ|uh|vâng|dạ|cho|cho phép|được|tốt|ổn|chuẩn|đúng|duyệt|đồng ý|chốt|lgtm|approve|approved|yes|yep|yeah|yup|sure|great|perfect|nice|good|looks good|alright|cool|thanks",
  "hãy|cứ|giúp|giúp anh|giúp tôi|giúp mình|nhờ em|phiền em|làm ơn|please|pls|plz|kindly|just|let's|lets|let’s|go|go ahead|go ahead and|feel free to|you can|you may|you to|need you to|want you to|i need you to|i want you to|time to",
  "giờ|giờ thì|bây giờ|now|tiếp|tiếp tục|tiếp theo|trước tiên|trước hết|đầu tiên|cuối cùng|first|next|finally|also|cũng|luôn|ngay|nhanh|vậy|vậy thì|thế|thế thì",
  "bấm|nhấn|chạy|lệnh|làm|tạo|tiến hành|thực hiện|run|execute|cut|do|ship|publish|create|make|the|a|squash|squash and|rebase|rebase and|gh pr|cái|con|còn|vụ|riêng|mark",
));
const TOLD_OF = within(phrases("đã|vừa|sẽ|sắp|hôm qua|was|were|had|has|have|will|would|gonna|going to|yesterday"));
const DEPENDS = within(phrases("nếu|trừ khi|chỉ khi|giả sử|ví dụ|liệu|có nên|for example|if|unless|until|whether|should|only when|only after"));
const STARTS_WITH_WAIT = leading(phrases("khi|khi nào|lúc nào|chừng nào|bao giờ|hễ|sau khi|trước khi|tới khi|đến khi|when|whenever|once|after|before|chờ tôi|chờ anh|chờ mình|chờ lệnh|đợi tôi|đợi anh|đợi mình|đợi lệnh|wait for me|wait for my|wait until i"));

const UNASKED = "không cần hỏi|không cần hỏi lại|ko cần hỏi|ko cần hỏi lại|khỏi hỏi|khỏi hỏi lại|khỏi cần hỏi|đừng hỏi|đừng hỏi lại|without asking|no need to ask|don't ask|không cần chờ|không cần đợi|khỏi chờ|khỏi đợi|no need to wait|don't wait|không cần báo|khỏi báo|no need to tell|đừng quên|don't forget";
const METHOD = "(?:(?:bằng|theo|(?:theo\\s+)?kiểu|dạng|cách|qua|(?:nhớ\\s+)?dùng|với|using|via|with|as|by|in|w/?)\\s+)?(?:a\\s+)?(?:squash|rebase|merge\\s+commit|fast-forward)(?:\\s+(?:and\\s+merge|merge|mode|commit))?";
const PLACE = "(?:vào|vô|sang|qua|lên|về|into|onto|to|on|in)\\s+(?:the\\s+)?(?:(?:nhánh|branch)\\s+[\\w./-]+|(?:main|master|dev|develop|staging|stg|uat|qa|prod|production|trunk|release|npm|github)(?:[-_/.][\\w./-]*)?|[\\w.-]+/[\\w./-]+)(?:\\s+branch)?";
const TAIL = new RegExp(`^(?:\\s+--?[a-z][\\w-]*(?:=\\S+)?|\\s*(?:${METHOD}|${PLACE}|${phrases(
  "đi|nhé|nhá|nha|nhe|nè|nghen|hen|hén|ha|ạ|á|đê|đó|đấy|này|kìa|nào|với(?! (?:pr )?#?\\d)|thôi|cái|nữa|em|em ơi|bạn|bạn ơi",
  "luôn|ngay|ngay lập tức|liền|lẹ|gấp|nhanh|nốt|hết|lại|tiếp|trước(?! đó)|giờ|bây giờ|được rồi|như thường lệ|như mọi khi|như đã bàn|như đã nói|như đã thống nhất|như cũ|như lần trước|theo plan|theo kế hoạch",
  "giúp|giúp anh|giúp tôi|giúp mình|giúp em|giùm|giùm anh|giùm tôi|dùm|dùm anh|dùm tôi|hộ|hộ anh|hộ tôi|cho anh|cho tôi|cho mình|cho em|cho rồi|cho xong|cho nhanh|cảm ơn|cám ơn",
  UNASKED,
  "now|right now|right away|asap|immediately|please|pls|plz|thanks|thank you|thx|for me|again|first|too|as well|as usual|as planned|as discussed|as agreed",
)})${END})`, "iu");
const REPORTS = new RegExp(`^\\s*(?:xong\\s+)?(?:rồi|xong)(?:\\s+(?:${phrases("đó|đấy|nha|nhé|mà|à|hả|chưa|á|ạ|nhỉ|em|anh|sao|hen|ha|luôn|thì sao")}))*\\s*(?:$|(?:nhưng|mà|sao|vẫn|bị|nên)${END})`, "iu");

const RELEASES = "release|phát\\s+hành|publish|ship";
const WORK = `${phrases("update|cập nhật|xoá|xóa|dọn|delete|remove|clean|báo|nhắn|thông báo|gửi|tell|ping|notify|announce|post|send|comment|reply|close|đóng|resolve|fix|sửa|bump|tag|push|đẩy|pull|kéo|deploy|cut|rebase|squash|dùng|use|using|tạo|create|mở|open|gán|assign|chuyển|move|chạy|run|rerun|restart|sync|tiếp tục|continue|start|bắt đầu")}|${RELEASES}|let\\s+\\S+\\s+know|(?:merge|gộp|ready)\\s+(?:pr\\s+)?#?\\d+`;
const NOT = "(?:đừng|chưa|không|ko|khỏi|khoan|don['’]?t|do\\s+not|not|no)";
const SPARES = new RegExp(`^\\s*(?:(?:nhưng|mà|but)\\s+)?(?:${NOT}(?:\\s+(?:cần|phải|vội|có))?\\s+(${WORK}|${phrases("đụng|động|touch|giữ|keep|viết|write|thêm|add|đổi|request")})|(?:giữ|keep)\\s+(?:lại\\s+|the\\s+)?(?:nhánh|branch))${END}`, "iu");
const TOPIC = new RegExp(`^\\s*(?:(?:còn|riêng)\\s+(?:pr\\s+)?#?(\\d+)|(?:(?:còn|mà|riêng)\\s+)?(?:pr\\s+)?#?(\\d+)\\s+(?:${phrases("thì|để|chưa|chờ|đợi|khoan|sau|later|can wait|stays|is not|isn't")})|(?:pr\\s+)?#?(\\d+)(?=\\s*$))${END}(?!.*${START}(?:${phrases("trước|first|before|comment|phút|giờ")})${END})`, "iu");
const ANOTHER = new RegExp(`^\\s*(?:${phrases("xem|check|look at|review|test|kiểm tra|làm|qua|sang")})(?:\\s+[^\\s\\d#]+){0,2}\\s+#?(\\d+)${END}`, "iu");
const TROUBLE = "(?:(?:có|bị|gặp|nó|it|there(?:['’]s|\\s+is)|any)\\s+)*(?:lỗi|gì|vấn\\s+đề|conflicts?|fails?|errors?|problems?|issues?|anything)";
const MERGING = "(?:merge|gộp|release)";
const OUTCOME = new RegExp(`${START}(?:(?:sau\\s+)?khi\\s+(?:nào\\s+)?(?:(?:${MERGING}|làm)\\s+)?xong(?!\\s+(?:pr\\s+)?#?\\d)|sau\\s+khi\\s+${MERGING}(?!\\s+(?:pr\\s+)?#?\\d)|(?:when|once|after)\\s+(?:(?:it|you|that)(?:['’](?:s|re)|\\s+(?:is|are))?\\s+)?(?:done|merged|finished|in|live|lands?|that)|(?:nếu|lỡ|khi|if|when)\\s+${TROUBLE}|${TROUBLE}(?=\\s+thì${END})|có\\s+gì(?=\\s+\\S)|(?<=\\S\\s+)(?:nếu|if)\\s+(?:có|cần|any|needed)(?=\\s*$))${END}(?:\\s+(?:thì|then)${END})?`, "giu");
const THEN = leading(phrases("rồi|xong|xong rồi|xong thì|sau đó|tiếp theo|tiếp đó|và|cùng|kèm|nhớ|then|and|after that|afterwards|also"));
const REASON = leading(`${phrases("for|to|so|without|vì(?! sao)|bởi vì|do(?! đâu)|because|since|as it|as the")}|(?:với|cả)(?=\\s+(?:pr\\s+)?#?\\d)|(?:để|cho)(?!\\s+(?:(?:${phrases("sau|mai|tối|chiều|sáng|trưa|đó|khi|lúc|lát|yên|tính")})${END}|(?:tôi|anh|mình|tui)(?:\\s*$|\\s+(?:\\S+\\s+)?(?:${phrases("xem|coi|check|kiểm|review|đọc|nghĩ")})${END})|(?:\\S+\\s+){1,2}(?:${phrases("làm|bấm|nhấn|merge|gộp|lo|release|phát hành|tự|quyết|duyệt|approve|xử|chốt")})${END}))`);
const STEP = new RegExp(`^\\s*(?:(?:${phrases("nhưng|mà|but|nhớ|em|bạn|please|pls|giúp|giúp anh|giúp tôi|cứ|hãy|tiện|tiện thể|just")})\\s+)*(?:${WORK})${END}(?!.*${START}(?:${phrases("duyệt|approve|review|quyết|bấm|nhấn|gộp(?! (?:pr )?#?\\d)|merge(?! (?:pr )?#?\\d)")})${END})`, "iu");
const FACT = new RegExp(`^(?=\\s*\\S+\\s+\\S).*${START}(?:${phrases("xanh|green|pass|passed|passing|ổn|ok|oke|okay|good|fine|clean|approved|reviewed|tested|checked|verified|sẵn sàng|ready|đủ|gấp|vội|urgent")}|(?:duyệt|approve|review|đọc|xem|check|test|kiểm\\s+tra)(?:\\s+\\S+){0,3}\\s+(?:rồi|xong)|đã\\s+(?:\\S+\\s+)?(?:duyệt|approve|review|đọc|xem|check|test|kiểm\\s+tra))${END}`, "iu");
const SOMEBODY = /^\s*(?:(?:[Tt]ôi|[Aa]nh|[Mm]ình|[Tt]ui|[Ii]|[Ww]e)(?![\p{L}\p{N}_])|\p{Lu}\p{Ll})/u;
const HOLDS = new RegExp(`${START}(?:${phrases(
  "chờ|đợi|hỏi|khoan|chưa|trước|thôi|mới|tự|thử|nếu|khi|thì|là|miễn|cần|phải|sẽ|hoãn|dừng|không|ko|đừng|hay|hoặc|nhỉ|chỉ|mai|nhầm|nhờ",
  "wait|waiting|hold|stop|first|before|only|until|unless|if|when|once|as soon|as long|assuming|provided|later|tomorrow|confirm|decide|ask|approval|permission|not|no|never|don't|must|need|needs|should|will|or|merged|myself|instead|actually|dry-run",
)}|run\\s+\\S+\\s+(?:by|past)|after(?!\\s*$)|let\\s+me(?!\\s+know))${END}|${START}đã(?:\\s+(?:nhé|nha|nhá|em|anh|ạ|đi|đó))*\\s*$`, "iu");
const DROPS_IT = leading("thôi");
const REFUSAL = phrases("đừng|không|ko|chưa|khoan|hoãn|dừng|tránh|cấm|chớ|khỏi|hủy|huỷ|bỏ|don't|don’t|dont|do not|never|not|no|stop|hold|wait|skip|without|cancel|avoid|won't|can't|cannot|shouldn't");
const REFUSED_BEFORE = within(REFUSAL);
const REFUSED_AFTER = leading(REFUSAL);

function without(text, pattern) {
  let rest = text;
  for (let hit = pattern.exec(rest); hit; hit = pattern.exec(rest)) rest = rest.slice(hit[0].length);
  return rest;
}

function sentenceAround(text, start, end) {
  const before = text.slice(Math.max(0, start - 400), start).split(SENTENCE_END).at(-1).replace(BULLET, "");
  return { before, after: text.slice(end, end + 400).split(SENTENCE_END)[0] };
}

const lastStep = (before) => before.split(STEP_MARK).at(-1).split(STEP_WORD).at(-1);

function leadsUpToRequest(before) {
  const parts = before.split(STEP_MARK);
  if (DEPENDS.test(before) || parts.some((part) => part.split(STEP_WORD).some((step) => STARTS_WITH_WAIT.test(step)))) return false;
  return !TOLD_OF.test(parts.at(-1)) && !without(lastStep(before), OPENER).trim();
}

const namesAnother = (hit, request) => Boolean(hit) && !request.includes(hit.slice(1).find(Boolean));

function sparesIt(clause, request) {
  const spared = SPARES.exec(clause);
  if (namesAnother(TOPIC.exec(clause), request)) return true;
  return Boolean(spared) && !(leading(RELEASES).test(request) && leading(RELEASES).test(spared[1] ?? ""));
}

function carriesOn(clause, request, known) {
  const rest = without(clause, TAIL);
  if (!rest.trim()) return true;
  const next = without(rest, THEN);
  if (sparesIt(next, request)) return true;
  if (!next.trim() || HOLDS.test(next)) return false;
  return (next !== rest && !SOMEBODY.test(next)) || REASON.test(next) || namesAnother(ANOTHER.exec(next), request) || known.some((shape) => shape.test(next));
}

export function asksNow(text, start, end) {
  const request = text.slice(start, end), rest = text.slice(end, end + 401);
  const [first, ...later] = rest.split(PAUSE);
  if (rest.length > 400 || rest.includes("?") || REPORTS.test(without(first, TAIL)) || !leadsUpToRequest(sentenceAround(text, start, end).before)) return false;
  return carriesOn(first, request, []) && later.map((clause) => clause.replace(BULLET, "")).every((clause) => !DROPS_IT.test(clause) && carriesOn(clause.replace(OUTCOME, " "), request, [STEP, FACT]));
}

export function refusesHere(text, start, end) {
  const { before, after } = sentenceAround(text, start, end);
  return REFUSED_BEFORE.test(lastStep(before)) || REFUSED_AFTER.test(after);
}
