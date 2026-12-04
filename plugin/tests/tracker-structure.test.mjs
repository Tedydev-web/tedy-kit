import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const TRACKER_WORDS = /openproject|OP#|work_packages|\.config\/op\b|github-issues|trackers\/github/i;
const REGISTRY = "lib/tracker.mjs";

test("core code names no tracker: OpenProject lives only in its pack, the registry and the shims", () => {
  const offenders = ["lib", "gates"].flatMap((dir) =>
    readdirSync(join(PLUGIN, dir))
      .filter((file) => file.endsWith(".mjs") && `${dir}/${file}` !== REGISTRY)
      .flatMap((file) =>
        readFileSync(join(PLUGIN, dir, file), "utf8")
          .split("\n")
          .flatMap((line, index) => (TRACKER_WORDS.test(line) ? [`${dir}/${file}:${index + 1}`] : [])),
      ),
  );
  assert.deepEqual(offenders, []);
});

test("skill, shared, agent and root prose says work item; only the OpenProject pack uses its own word, work package", () => {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const dirs = ["skills", "shared", "agents"];
  const offenders = dirs.flatMap((dir) =>
    readdirSync(join(PLUGIN, dir), { recursive: true })
      .filter((file) => file.endsWith(".md"))
      .flatMap((file) =>
        readFileSync(join(PLUGIN, dir, file), "utf8")
          .split("\n")
          .flatMap((line, index) => (/\bwork packages?\b/i.test(line) ? [`${dir}/${file}:${index + 1}`] : [])),
      ),
  );
  const rootOffenders = ["README.md", "GLOSSARY.md", "SECURITY.md"].flatMap((file) =>
    readFileSync(join(repo, file), "utf8")
      .split("\n")
      .flatMap((line, index) => (/\bwork packages?\b/i.test(line) && !line.includes("in OpenProject") ? [`${file}:${index + 1}`] : [])),
  );
  assert.deepEqual([...offenders, ...rootOffenders], []);
});
