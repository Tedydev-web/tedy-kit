import { approvalCodes, isMultiSelect, namesLease, optionReleases, refusalWord, rememberAsked, requestedCommands, rootSession, waitingApproval } from "./action-grant.mjs";
import { optionLabels, questionsOf } from "./user-words.mjs";

const marked = (codes) => codes.map((code) => `[AP-${code}]`).join(" ");
const STAGE = '`node <plugin>/scripts/outbox.mjs stage --cmd "<command>"`';

function unknownCode(codes, against) {
  const next = against
    ? `Option 1 does not approve the action, so do not run it yet: ${STAGE} prints its code. Keep your order and put the code in the label of the option that approves.`
    : `Run the command first: when it needs the user, the refusal prints its code; ${STAGE} prints one without running it.`;
  return `tedy gate: ${marked(codes)} is not a code the kit waits on in this session, so the user's answer would release nothing and they would be asked twice. ${next} A question that releases no command needs no code.`;
}

function alreadyRequested(commands, against) {
  const run = `run ${commands.length > 1 ? "each as the only command of its own call, in this order" : "it as the only command of the call"}: ${commands.map((command) => `\`${command}\``).join(", ")}`;
  return against
    ? `tedy gate: the user's last message already asks for this, and option 1 does not approve it. Ask the same question without a code, with your advice first. If they still want it, ${run}.`
    : `tedy gate: the user's last message already asks for this, so no approval is needed. R${run.slice(1)}. If you found a reason not to, ask about that reason without a code.`;
}

function unreadable(question, codes, releases) {
  const labels = optionLabels(question);
  const unread = codes.filter((code) => !releases.some((option) => !option.second && option.codes.includes(code)));
  const inLabels = labels.some((label) => approvalCodes(label).length);
  const refusal = labels.find((label, index) => refusalWord(label) && (inLabels ? approvalCodes(label).some((code) => unread.includes(code)) : index === 0 && !isMultiSelect(question)));
  if (refusal) {
    const role = inLabels ? `carries ${marked(unread)}` : "is option 1, which approves when no label carries the code";
    return `tedy gate: "${refusal}" ${role}, but its word "${refusalWord(refusal)}" reads as a refusal. If you advise against the action, keep your order and put ${marked(unread)} in the label of the option that approves. If this option does approve, say what will be done without that word.`;
  }
  const apart = codes.length > 1 && !inLabels && labels.slice(1).some((label, index) => !refusalWord(label) && !releases[index + 1].lease);
  return unread.length || apart ? `tedy gate: the kit cannot tell which option releases ${marked(unread.length ? unread : codes)}. Keep your order and put each code in the label of every option that approves its command.` : null;
}

function looseLease(waiting, releases) {
  for (const staged of waiting.filter(({ leaseEligible }) => leaseEligible)) {
    const loose = releases.find((option) => option.second && option.codes.length && !namesLease(staged, option.label));
    if (loose) return `tedy gate: "${loose.label}" would not count as a lease. Write that option as "Allow on ${staged.leaseScope} for 30 min", or leave out the words about 30 minutes or this session.`;
  }
  return null;
}

export function unusableApproval(input, options = {}) {
  const session = rootSession(input);
  const asked = [];
  for (const question of questionsOf(input?.tool_input)) {
    const text = String(question?.question ?? "");
    const codes = approvalCodes([text, ...optionLabels(question)].join("\n"));
    if (!codes.length) continue;
    const releases = optionReleases(question);
    const against = !isMultiSelect(question) && !releases[0]?.codes.length;
    const waiting = codes.map((code) => waitingApproval(code, session, options));
    const unknown = codes.filter((_, index) => !waiting[index]);
    if (unknown.length) return unknownCode(unknown, against);
    const requested = waiting.map((staged) => requestedCommands(staged, input, options));
    if (requested.every(Boolean)) return alreadyRequested(requested.flat(), against);
    const unclear = unreadable(question, codes, releases) ?? looseLease(waiting, releases);
    if (unclear) return unclear;
    for (const code of codes) asked.push([code, { question: text, approve: releases.filter((option) => !option.second && option.codes.includes(code)).map(({ label }) => label) }]);
  }
  for (const [code, words] of asked) rememberAsked(code, session, words, options);
  return null;
}
