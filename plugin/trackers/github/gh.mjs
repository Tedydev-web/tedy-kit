import { execFileSync } from "node:child_process";

export function gh(args, input) {
  try {
    return execFileSync("gh", args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const message = String(error.stderr || error.message).trim().split("\n")[0];
    const failure = new Error(`gh ${args.slice(0, 4).join(" ")}: ${message}`);
    failure.status = /\b404\b|Not Found/.test(message) ? 404 : null;
    throw failure;
  }
}

export function api(path, { method = "GET", body } = {}) {
  const out = gh(["api", "-X", method, path, ...(body === undefined ? [] : ["--input", "-"])], body === undefined ? undefined : JSON.stringify(body));
  return out.trim() ? JSON.parse(out) : null;
}

export const apiPages = (path) => JSON.parse(gh(["api", "-X", "GET", path, "--paginate", "--slurp"])).flat();

export function unlessMissing(read) {
  try {
    return read();
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}
