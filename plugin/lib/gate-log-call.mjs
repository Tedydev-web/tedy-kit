import { createRequire } from "node:module";

const HEAD = 200;
const NO_INVENTORY = Object.freeze({ maps: [], infra: null });
export const WITHHELD = "(withheld: the command holds a secret value)";
export const UNCHECKED = "(withheld: the command could not be checked for a secret value)";

export const head = (text) => String(text ?? "").slice(0, HEAD);

export function commandHead(command, cwd = "/") {
  try {
    const { classifyCommand } = createRequire(import.meta.url)("./infra-classify.mjs");
    return classifyCommand(command, cwd, NO_INVENTORY).findings.some((finding) => finding.secretInArgv) ? WITHHELD : head(command);
  } catch (error) {
    process.stderr.write(`tedy gate log: ${error.message}\n`);
    return UNCHECKED;
  }
}

export function callFields(input) {
  const fields = input?.tool_input ?? {};
  const text = [fields.command, fields.code].find((value) => typeof value === "string");
  if (text !== undefined) return { command: commandHead(text, typeof input.cwd === "string" ? input.cwd : "/") };
  const file = [fields.file_path, fields.path, fields.notebook_path].find((value) => typeof value === "string");
  return file === undefined ? {} : { file };
}
