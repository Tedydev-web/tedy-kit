import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { RUNNER_SECRET_DIR } from "./infra-classify-aws.mjs";
import { positionals } from "./infra-classify-tools.mjs";

const INSERT_FLAGS = new Set(["-m", "--multiline", "-f", "--force"]);
const NAME_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

export const passEntry = (source) => String(source).replace(/^pass:/, "").replace(/\.gpg$/, "");

export function passInsert(context, argv) {
  const [, verb, ...args] = argv;
  if (verb !== "insert") return null;
  const unknown = args.filter((word) => word.startsWith("-") && !INSERT_FLAGS.has(word));
  if (unknown.length) return { refusal: `pass insert takes only -m and -f here, not ${unknown.join(" ")}` };
  if (!args.includes("-m") && !args.includes("--multiline")) return { refusal: "use pass insert -m, so the runner can write the whole value on stdin" };
  const [entry, extra] = positionals(args);
  if (!entry || extra !== undefined) return { refusal: "pass insert names exactly one entry" };
  const secret = context.secrets.find((candidate) => String(candidate.source).startsWith("pass:") && passEntry(candidate.source) === passEntry(entry));
  if (!secret) return { refusal: `${context.spec} maps no secret to pass:${entry}` };
  if (!context.passRoot) return { refusal: "infra.json names no pass.root, so the runner cannot write the secret" };
  return { entry: passEntry(entry), secret };
}

const inputRoot = (state) => join(resolve(state), RUNNER_SECRET_DIR);

export function newInputFile(state) {
  mkdirSync(inputRoot(state), { recursive: true, mode: 0o700 });
  const file = join(mkdtempSync(join(inputRoot(state), "input-")), "value");
  writeFileSync(file, "", { mode: 0o600 });
  return file;
}

export function readInput(state, path) {
  const file = resolve(String(path ?? ""));
  if (!path || dirname(dirname(file)) !== inputRoot(state) || !/^input-[^/]+$/.test(dirname(file).slice(inputRoot(state).length + 1)) || !file.endsWith("/value")) return { refusal: `--input takes the file \`infra-run.mjs input\` made under ${inputRoot(state)}, not ${path ?? "nothing"}` };
  if (!existsSync(file)) return { refusal: `${file} is gone; make a new one with \`infra-run.mjs input\`` };
  const text = readFileSync(file, "utf8");
  return text.trim() ? { file, text, digest: createHash("sha256").update(text).digest("hex") } : { refusal: `${file} is empty; fill it in your own editor first` };
}

export const dropInput = (file) => rmSync(dirname(file), { recursive: true, force: true });

export function variableNames(value) {
  const text = String(value ?? "");
  const lines = text.split(/\r?\n/).flatMap((line) => [line.match(NAME_LINE)?.[1]].filter(Boolean));
  if (lines.length) return [...new Set(lines)].sort();
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed).sort() : [];
  } catch {
    return [];
  }
}

const listed = (names) => (names.length ? names.join(", ") : "none");

export function namesChange(before, after) {
  const [old, now] = [variableNames(before), variableNames(after)];
  return `names in the new value: ${listed(now)}\nadded: ${listed(now.filter((name) => !old.includes(name)))}\nremoved: ${listed(old.filter((name) => !now.includes(name)))}`;
}

export function namesDrift(sync, passValue, targetValue) {
  if (typeof targetValue !== "string") return `drift ${sync}: the target was not read back (${targetValue?.unreadable ?? "no reader"}), so its names are unchecked`;
  const [pass, target] = [variableNames(passValue), variableNames(targetValue)];
  const onlyPass = pass.filter((name) => !target.includes(name));
  const onlyTarget = target.filter((name) => !pass.includes(name));
  return onlyPass.length || onlyTarget.length ? `drift ${sync}: the names differ; only in pass: ${listed(onlyPass)}; only in the target: ${listed(onlyTarget)}` : `drift ${sync}: none; pass and the target hold the same ${pass.length} names (${listed(pass)})`;
}
