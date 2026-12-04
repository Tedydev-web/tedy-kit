import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const SCANNED = ["skills", "shared", "lib", "gates", "agents", "hooks"];
const ROOT_DOCS = ["README.md", "GLOSSARY.md", "SECURITY.md"];

test("the engine never cites a rule by number, because each profile numbers its rules its own way", () => {
  const pluginHits = SCANNED.flatMap((dir) =>
    readdirSync(join(PLUGIN, dir), { recursive: true })
      .filter((file) => /\.(md|mjs|json)$/.test(file) && !file.endsWith("rules-template.md"))
      .flatMap((file) => readFileSync(join(PLUGIN, dir, file), "utf8").split("\n").flatMap((line, index) => (/\brules? \d+\b/i.test(line) ? [`${dir}/${file}:${index + 1}`] : []))),
  );
  const rootHits = ROOT_DOCS.flatMap((file) =>
    readFileSync(join(REPO, file), "utf8")
      .split("\n")
      .flatMap((line, index) => (/\brules? \d+\b/i.test(line) ? [`${file}:${index + 1}`] : [])),
  );
  assert.deepEqual([...pluginHits, ...rootHits], []);
});
