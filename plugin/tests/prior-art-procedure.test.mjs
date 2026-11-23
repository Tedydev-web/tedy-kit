import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const PAGES = ["docs/prior-art/procedure.md", "docs/prior-art/templates.md"];

export function procedureProblems(texts, exists) {
  const problems = [];
  if (Buffer.byteLength(texts["docs/prior-art/procedure.md"]) > 8192) problems.push("procedure.md is over 8 KB");
  for (const [page, text] of Object.entries(texts)) {
    for (const [script] of text.matchAll(/(?<![\w./-])[\w./-]*[\w-]\.(?:mjs|py)\b/g)) {
      if (!script.includes("/") || exists(script)) continue;
      problems.push(`${page} names ${script}, which does not exist`);
    }
  }
  return problems;
}

test("the research procedure stays within 8 KB and names only scripts that exist", () => {
  const texts = Object.fromEntries(PAGES.map((page) => [page, readFileSync(join(REPO, page), "utf8")]));
  assert.deepEqual(procedureProblems(texts, (path) => existsSync(join(REPO, path))), []);
});

test("procedureProblems flags an oversized procedure and a script that is gone", () => {
  const texts = { "docs/prior-art/procedure.md": `${"x".repeat(8193)} plugin/scripts/gone-script.py`, "docs/prior-art/templates.md": "plugin/scripts/prior-art-index.mjs" };
  assert.deepEqual(procedureProblems(texts, (path) => path === "plugin/scripts/prior-art-index.mjs"), ["procedure.md is over 8 KB", "docs/prior-art/procedure.md names plugin/scripts/gone-script.py, which does not exist"]);
});
