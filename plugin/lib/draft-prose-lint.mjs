import { prdLocator } from "./prd-section.mjs";
import { secretShaped } from "./public-scan.mjs";
import { findUnsafeUnicode } from "./unicode-safety.mjs";

export const MAX_BODY = 360;
export const MAX_CHAT = 600;
export const MAX_FIGMA_CHAT = 280;
export const PRD_HEADER = /^PRD (?:EPIC (\d{2}) )?· (\S+) .+:$/;
export const SPEC_HEADER = /^SPEC (\S+\.md):(\d+):$/;
const FOREIGN_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
const MENTION = /(?<![\w.@/+-])@[A-Za-z0-9][\w-]*/;
const COMMENT_RULES = {
  vi: { ending: "ạ.", fillers: /anh ơi|cảm ơn|thank|hy vọng[^\n]{0,20}giúp|chắc chắn rồi|câu hỏi rất hay|rất vui được hỗ trợ|nếu cần thêm[^\n]{0,20}cứ báo|hãy cùng đi sâu|nhìn chung,|tóm lại,|đóng vai trò then chốt|không chỉ [^\n]{1,40} mà còn/i, fillerHint: 'drop openers, AI-slop framing, and chatbot fillers such as "Anh ơi", "cảm ơn", "hy vọng giúp", or "nhìn chung,"', userSees: 'vd "app hiện đang theo Figma"' },
  en: { ending: ".", fillers: /^\W*(hi|hey|hello)\b|\bthanks?\b|thank you|\b(?:i hope this helps|certainly!|great question|happy to help|let me know if you have any questions|as an ai\b|delve into|here is the updated|let['’]s dive in|here['’]s the thing|it['’]s worth noting|it is important to note)|(?:^|[.!?]\s+)(?:in conclusion|to summarize),/i, fillerHint: 'drop openers, AI-slop framing, and chatbot fillers such as "Hi", "thanks", "I hope this helps", or "Let\'s dive in"', userSees: 'e.g. "the app follows Figma today"' },
};
const CURLY_QUOTES = /[“”]/;
const HEDGE_WEASELS = /\b(?:could potentially|may allow|could be used to|might possibly)\b|có thể tiềm ẩn khả năng/i;
const DEV_WORDS = /(?<![\p{L}\d_])(BE|FE|backend|frontend|API|endpoint|schema|DB|database|Mongo|payload|relay|worker|cron|webhook|commit|merge|deploy|PR|on-chain|smart contract|contract(?! address)|v\d+)(?![\p{L}\d_])/giu;
const MAX_LOCATORS = 3;
const URL_SPAN = /https?:\/\/\S+/gi;
const BARE_FIGMA_NODE_ID = /(?<![/\w=:.-])I?\d{3,}:\d{3,}(?:;\d+:\d+)*(?![\w:-])/g;
const NAMED_FIGMA_NODE_ID = /\b(?:frame|node|figma)\s+(I?\d+:\d+(?:;\d+:\d+)*|I?\d{3,}-\d+(?:;\d+-\d+)*|I?\d+-\d{3,}(?:;\d+-\d+)*)\b/gi;
const READER_E_ADDRESS_VI = /(?:^|[\s,(])(?:nha|nhé|nhe|ơi|oi|ko|không|hả|ha|chưa|chua|nhỉ|nhi)\s+e(?=$|[?.!,…)]|\s+(?:nha|nhé|nhe|ơi|oi|ạ|ha|hả)(?=$|[^\p{L}\p{M}\p{N}_]))/iu;
const NUMBERED_LIST_1 = /(?:^|\n)\s*1\.\s/;
const NUMBERED_LIST_2 = /(?:^|\n)\s*2\.\s/;

export function findBareFigmaNodeIds(text, { stripCode = false } = {}) {
  let source = String(text ?? "").normalize("NFC");
  if (stripCode) source = withoutCodeSpans(source, " ");
  source = source.replace(/"[^"]*"|“[^”]*”/g, '""').replace(URL_SPAN, "");
  return [
    ...new Set([
      ...[...source.matchAll(BARE_FIGMA_NODE_ID)].map((match) => match[0]),
      ...[...source.matchAll(NAMED_FIGMA_NODE_ID)].map((match) => match[1]),
    ]),
  ];
}

export function commentRules(lang) {
  const rules = COMMENT_RULES[lang];
  if (!rules) throw new Error(`no comment rules for language "${lang}"; supported: ${Object.keys(COMMENT_RULES).join(", ")}`);
  return rules;
}

function withoutCodeSpans(text, filler = "``") {
  const runs = [...text.matchAll(/`+/g)].map((match) => [match.index, match[0].length]);
  const byLength = new Map();
  runs.forEach(([, length], at) => {
    if (!byLength.has(length)) byLength.set(length, { at: [], next: 0 });
    byLength.get(length).at.push(at);
  });
  let kept = "";
  let index = 0;
  for (let at = 0; at < runs.length; ) {
    const [start, length] = runs[at];
    const same = byLength.get(length);
    while (same.next < same.at.length && same.at[same.next] <= at) same.next += 1;
    if (same.next === same.at.length) {
      at += 1;
      continue;
    }
    const close = same.at[same.next];
    kept += text.slice(index, start) + filler;
    index = runs[close][0] + length;
    at = close + 1;
  }
  return kept + text.slice(index);
}

function withoutSpans(text) {
  return withoutCodeSpans(text).replace(/"[^"]*"/g, '""').replace(/“[^”]*”/g, '""');
}

export function lintComment(body, lang) {
  const rules = commentRules(lang);
  const problems = [];
  const text = body.normalize("NFC");
  const [first, ...rest] = text.split("\n");
  if (text.includes("```")) problems.push("no code block in a comment");
  if (text.length > MAX_BODY) problems.push(`body is ${text.length} characters; keep it at or under ${MAX_BODY}`);
  if (text.includes("![")) problems.push("no Markdown image in a comment");
  const code = withoutCodeSpans(text);
  const mention = code.match(MENTION);
  if (mention) problems.push(`"${mention[0]}" notifies that person; drop it or put it in backticks`);
  if (text.split("\n").some(secretShaped)) problems.push("credential-shaped text in the comment; remove it");
  if (findUnsafeUnicode(body).length) problems.push("invisible or bidirectional Unicode control characters in the comment; remove them");
  if (!first.trimEnd().endsWith(rules.ending)) problems.push(`the first line must end with "${rules.ending}"`);
  if (/[.!?]\s+\S/.test(withoutSpans(first.trim()).slice(0, -rules.ending.length))) problems.push("the first line must be one sentence");
  if (rules.fillers.test(withoutSpans(first))) problems.push(rules.fillerHint);
  if (CURLY_QUOTES.test(withoutCodeSpans(first))) problems.push('use straight double quotes ("...") instead of curly quotes so verbatim UI/PRD quote matching works');
  if (HEDGE_WEASELS.test(withoutSpans(first))) problems.push("avoid vague hedge phrasing; state the concrete defect or reachable condition instead");
  if (FOREIGN_SCRIPT.test(withoutCodeSpans(text, ""))) problems.push("non-Latin characters outside backticks");
  for (const id of findBareFigmaNodeIds(first, { stripCode: true })) {
    problems.push(`bare Figma node id "${id}" cannot be searched in Figma; link the Figma frame URL ([Figma](...node-id=...)) instead`);
  }
  rest.forEach((line, offset) => {
    const previous = offset === 0 ? first : rest[offset - 1];
    if (!line.trim()) return;
    if (line.startsWith("PRD ") || line.startsWith("SPEC ")) {
      if (line.startsWith("PRD ") && !PRD_HEADER.test(line)) problems.push(`PRD header must read "PRD EPIC <nn> · <id> <locator>:" or, for a PRD not split by epic, "PRD · <id> <locator>:", got "${line}"`);
      if (line.startsWith("SPEC ") && !SPEC_HEADER.test(line)) problems.push(`SPEC header must read "SPEC <path>:<line>:" with the path of a prd.files markdown file, got "${line}"`);
      if (!rest[offset + 1]?.startsWith("> ")) problems.push(`"${line}" must be followed by a "> " quote line`);
      return;
    }
    if (line.startsWith("> ")) {
      if (!/^(PRD|SPEC) |^> /.test(previous)) problems.push('a "> " quote must sit right under its PRD or SPEC header');
      return;
    }
    problems.push(`only a PRD block or a SPEC block may follow the first sentence, got "${line}"`);
  });
  return problems;
}

export function lintChatComment(text, channel, lang, locator = prdLocator(undefined)) {
  const rules = commentRules(lang);
  const problems = [];
  const body = text.normalize("NFC").trim();
  if (!body) return ["the comment is empty"];
  if (body.includes("```")) problems.push("no code block in a comment");
  if (body.length > MAX_CHAT) problems.push(`comment is ${body.length} characters; keep it at or under ${MAX_CHAT}`);
  if (body.split("\n").some(secretShaped)) problems.push("credential-shaped text in the comment; remove it");
  if (findUnsafeUnicode(text).length) problems.push("invisible or bidirectional Unicode control characters in the comment; remove them");
  if (rules.fillers.test(withoutSpans(body))) problems.push(rules.fillerHint);
  if (CURLY_QUOTES.test(withoutCodeSpans(body))) problems.push('use straight double quotes ("...") instead of curly quotes so verbatim UI/PRD quote matching works');
  if (HEDGE_WEASELS.test(withoutSpans(body))) problems.push("avoid vague hedge phrasing; state the concrete defect or reachable condition instead");
  if (FOREIGN_SCRIPT.test(withoutCodeSpans(body, ""))) problems.push("non-Latin characters outside backticks");
  if (channel === "figma" && !/^@\S/.test(body)) problems.push("a Figma comment opens with the @handle of whoever owns the fix");
  for (const id of findBareFigmaNodeIds(body)) {
    problems.push(
      channel === "figma"
        ? `bare Figma node id "${id}" cannot be searched in Figma; pin directly on that frame, describe its position relative to this frame, or link the full Figma URL`
        : `bare Figma node id "${id}" cannot be searched in Figma; link the full Figma frame URL instead`,
    );
  }
  if (lang === "vi" && READER_E_ADDRESS_VI.test(withoutSpans(body))) {
    problems.push('the writer is always the youngest in the thread: never address the PM or designer as "e" (e.g. "nha e", "đúng ko e?"); end with "ạ" or "nha" instead');
  }
  if (channel === "doc" && /(^|\s)@\S/.test(body)) problems.push("a Doc comment tags nobody");
  const prose = body.replace(/"[^"]*"|“[^”]*”/g, "");
  const devWords = [...new Set([...prose.matchAll(DEV_WORDS)].map((match) => match[0]))];
  if (devWords.length) problems.push(`the PM and designer read business rules, not how it is built: say what the app user sees instead of ${devWords.map((word) => `"${word}"`).join(", ")} (${rules.userSees}), and keep the technical reason in the item's note`);
  const locators = prose.match(locator) ?? [];
  if (locators.length > MAX_LOCATORS) problems.push(`${locators.length} PRD places in one comment; one comment asks for one change, so split it (at most ${MAX_LOCATORS} places)`);
  if (/[→↔⇒]/.test(prose)) problems.push("write arrows out in words; a PM reads → and ↔ as code");
  return problems;
}

export function lintChatCommentWarnings(text, channel) {
  if (channel !== "figma") return [];
  const warnings = [];
  const body = text.normalize("NFC").trim();
  if (!body) return warnings;
  if (body.length > MAX_FIGMA_CHAT) {
    warnings.push(`warning: Figma comment is ${body.length} characters (recommended <= ${MAX_FIGMA_CHAT}); trim to 1-2 short sentences since the pin already carries screen context`);
  }
  if (NUMBERED_LIST_1.test(body) && NUMBERED_LIST_2.test(body)) {
    warnings.push("warning: Figma comment lists multiple numbered items; prefer one comment per change/frame in the same batch so each thread can be resolved independently");
  }
  return warnings;
}
