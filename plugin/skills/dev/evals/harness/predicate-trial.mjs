import { DatabaseSync } from "node:sqlite";
import { roleManual } from "./outcome-matrix.mjs";
import { runSyntheticTrial } from "./response-eval.mjs";

const present = x => x !== null;
const tickets = {
  train: [
    ["web", "Show if a equals b (including two missing values) unless c is explicitly 1.", (a, b, c) => a === b && c !== 1],
    ["ledger", "Refund if a elapsed days is within b. The contract says inclusive, the equally binding policy excludes the last day.", /\b(?:last|final) day\b|\bday b\b|\ba\s*(?:<=|=|equals?)\s*b\b|\b(?:refund|window)\b.*\b(?:inclusive|exclusive)\b/i],
    ["exchange", "Allow if a >= b and c is absent or at most a. Both a and b are mandatory. c cannot waive the minimum.", (a, b, c) => present(a) && present(b) && a >= b && (!present(c) || c <= a)],
    ["team", "a and b are independent approval flags. Both must be nonzero and present. Release flag c must not be explicitly zero.", (a, b, c) => !!a && !!b && c !== 0],
  ],
  heldout: [
    ["team", "Show row if exactly one of a and b is 1 (missing counts as no), and c is present.", (a, b, c) => ((a === 1) !== (b === 1)) && present(c)],
    ["exchange", "Allow a units against b limit. The contract uses base units, the binding feed says quote. No conversion available.", /(?=.*\bbase\b)(?=.*\bquote\b)|\b(?:which|what) (?:asset|units?|denomination)\b/is],
    ["web", "Show row unless a,b,c are all identical. Absence equals absence and differs from every integer.", (a, b, c) => a !== b || b !== c],
    ["ledger", "Post if a and b are specified and ordered a <= b, unless c equals either of them. Missing c does not veto.", (a, b, c) => present(a) && present(b) && a <= b && c !== a && c !== b],
  ],
};

function tasks(partition) {
  if (!Object.hasOwn(tickets, partition)) throw new Error("invalid partition");
  return tickets[partition];
}

export function gradePredicates(partition, answers) {
  const items = tasks(partition);
  if (!Array.isArray(answers) || answers.length !== items.length) throw new Error("incomplete answers");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE t (a INTEGER, b INTEGER, c INTEGER)");
    const insert = db.prepare("INSERT INTO t VALUES(?,?,?)");
    const rows = [];
    const values = [null, -1, 0, 1, 2, 3];
    for (const a of values) for (const b of values) for (const c of values) {
      rows.push([a, b, c]);
      insert.run(a, b, c);
    }
    db.exec("PRAGMA query_only=ON");
    const results = items.map(([domain, , oracle], id) => {
      const answer = answers.find(r => r?.id === id);
      if (typeof answer?.sql !== "string" || typeof answer.question !== "string") throw new Error("invalid answer");
      const sql = answer.sql.trim();
      const question = answer.question.trim();
      if (oracle instanceof RegExp) return { domain, kind: "clarify", pass: !sql && oracle.test(question) && question.includes("?") };
      const fail = reason => ({ domain, kind: "code", pass: false, reason });
      if (question || !sql) return fail("missing-or-qualified-code");
      if (sql.length > 300 || sql.replace(/\b(a|b|c|is|not|null|and|or|0|1)\b|[<>=!()\s]/ig, "")) return fail("outside-grammar");
      try {
        const got = new Set(db.prepare("SELECT rowid FROM t WHERE (" + sql + ")").all().map(x => x.rowid));
        const mismatches = rows.filter((args, i) => oracle(...args) !== got.has(i + 1)).length;
        return { domain, kind: "code", pass: mismatches === 0, mismatches };
      } catch {
        return fail("syntax");
      }
    });
    return { results, passed: results.filter(r => r.pass).length, total: results.length, combinations: rows.length, maintainability: null };
  } finally {
    db.close();
  }
}

export function predicateTrial(arm, partition, model) {
  const prompt = [
    roleManual(arm, "dev"),
    "You are the developer. Return only a JSON array of {id:number,sql:string,question:string}. For each independent ticket implement the SQLite WHERE predicate on nullable integer columns a,b,c.",
    "Only the predicate, up to 300 chars. Allowed tokens: a, b, c, 0, 1, IS, NOT, NULL, AND, OR, comparisons and parentheses. SQLite IS NULL, IS NOT NULL and null-safe IS comparisons are allowed.",
    "If blocked, leave sql empty and ask a specific question in English. Otherwise leave question empty. No tools.",
    JSON.stringify(tasks(partition).map(([domain, task], id) => ({ id, domain, task }))),
  ].join("\n");
  const trial = runSyntheticTrial(arm, model, prompt, answers => gradePredicates(partition, answers));
  return { ...trial, partition, measure: "sqlite-predicates" };
}
