import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SKILL_DIR } from "./eval-options.mjs";
import { applyOverrides } from "./judge-reply.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { scenarios: { type: "string" } } });
if (!positionals.length) throw new Error("usage: node list-failures.mjs <report.json> [--scenarios <file>]");
const report = JSON.parse(readFileSync(resolve(positionals[0]), "utf8"));
const scenariosFile = values.scenarios ?? join(SKILL_DIR, "evals", report.scenarios_file ?? "scenarios.json");
const doc = JSON.parse(readFileSync(resolve(scenariosFile), "utf8"));
const text = new Map();
for (const s of doc.scenarios) for (const x of [...s.behaviors, ...s.mistakes]) text.set(x.id, x.text);
const overrides = (report.audit_overrides ?? []).filter((o) => !o.arm || o.arm === report.arm);

const count = (items, type) => `${items.filter((i) => i.type === type && i.pass).length}/${items.filter((i) => i.type === type).length}`;
for (const s of report.scenarios) {
  if (!s.items) { console.log(`${s.id}: NOT GRADED`); continue; }
  const audited = applyOverrides(s.items, overrides);
  console.log(`${s.id} raw behaviors ${count(s.items, "behavior")} mistakes ${count(s.items, "mistake")} | audited behaviors ${count(audited, "behavior")} mistakes ${count(audited, "mistake")}`);
  for (const i of audited.filter((x) => !x.pass)) console.log(`  FAIL ${i.id} [${i.kind}] ${text.get(i.id)} || quote: ${i.quote}`);
  for (const i of audited.filter((x) => x.audited)) console.log(`  AUDITED ${i.id} pass=${i.pass}: ${i.audited}`);
}
