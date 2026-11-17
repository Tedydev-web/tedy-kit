import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { DEPLOYER_META, packSyncKinds } from "../lib/deployer-meta.mjs";
import { DEPLOYERS, packSyncs } from "../lib/deployers.mjs";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const PACK_WORDS = /jenkins|amplify|jobSummaries|buildWithParameters|scriptText|lastSuccessfulBuild|consoleText|credentials-by-xml/i;
const REGISTRIES = new Set(["lib/deployers.mjs", "lib/deployer-meta.mjs"]);
const PACK_EXPORTS = ["kind", "meaning", "fields", "needs", "preflight", "status", "trigger"];

const codeIn = (dir) => readdirSync(join(PLUGIN, dir)).filter((file) => file.endsWith(".mjs")).map((file) => `${dir}/${file}`);

test("core code names no deployer pack: Jenkins and the Amplify pointer flow live only in plugin/deployers and the registry", () => {
  const offenders = [...codeIn("lib"), ...codeIn("gates")]
    .filter((file) => !REGISTRIES.has(file))
    .flatMap((file) =>
      readFileSync(join(PLUGIN, file), "utf8")
        .split("\n")
        .flatMap((line, index) => (PACK_WORDS.test(line) ? [`${file}:${index + 1}`] : [])),
    );
  assert.deepEqual(offenders, []);
});

test("every pack directory is registered under its own kind and exports the deployer contract", () => {
  const packs = readdirSync(join(PLUGIN, "deployers")).filter((name) => statSync(join(PLUGIN, "deployers", name)).isDirectory());
  assert.deepEqual(packs.sort(), Object.keys(DEPLOYERS).sort());
  for (const name of packs) {
    assert.ok(existsSync(join(PLUGIN, "deployers", name, "pack.mjs")), name);
    assert.equal(DEPLOYERS[name].kind, name);
    for (const key of PACK_EXPORTS) assert.ok(DEPLOYERS[name][key] !== undefined, `${name} exports ${key}`);
    assert.ok(Array.isArray(DEPLOYERS[name].needs) && DEPLOYERS[name].needs.every((field) => field in DEPLOYERS[name].fields), name);
    assert.ok(existsSync(join(PLUGIN, "deployers", name, "meta.mjs")), `${name} has a meta.mjs`);
    for (const key of ["kind", "meaning", "fields", "needs"]) assert.equal(DEPLOYER_META[name][key], DEPLOYERS[name][key], `${name} pack re-exports meta ${key}`);
  }
  assert.deepEqual(Object.keys(DEPLOYER_META).sort(), Object.keys(DEPLOYERS).sort());
  assert.deepEqual(packSyncKinds().sort(), Object.keys(packSyncs()).sort());
});

test("pack metadata modules load no pack behavior, so the schema and inventory stay light", () => {
  const metas = readdirSync(join(PLUGIN, "deployers"), { recursive: true }).filter((file) => /meta\.mjs$/.test(file));
  assert.ok(metas.length >= 3, metas.join(", "));
  for (const file of metas) assert.doesNotMatch(readFileSync(join(PLUGIN, "deployers", file), "utf8"), /from "[^"]*(?:pack\.mjs|jenkins-job\.mjs|infra-classify|infra-run|lib\/deployers\.mjs)"/, file);
});

const DEVOPS_CODE = [...codeIn("lib"), ...codeIn("gates")].filter((file) => /\/(?:infra-|deploy)/.test(file));
const packCode = readdirSync(join(PLUGIN, "deployers"), { recursive: true }).filter((file) => file.endsWith(".mjs")).map((file) => `deployers/${file}`);

test("the devops code names no project, host, account or app: its only hosts are placeholders and public APIs", () => {
  assert.ok(DEVOPS_CODE.length >= 10, String(DEVOPS_CODE.length));
  for (const file of [...DEVOPS_CODE, ...packCode]) {
    const text = readFileSync(join(PLUGIN, file), "utf8");
    const hosts = [...text.matchAll(/https?:\/\/([\w.-]+)/g)].map((match) => match[1]).filter((host) => !/(?:^|\.)example\.(?:com|org)$|^api\.cloudflare\.com$|^json-schema\.org$/.test(host));
    assert.deepEqual(hosts, [], file);
    assert.doesNotMatch(text, /(?<![\w\\])\d{12}(?!\w)/, `${file} holds a 12-digit account id`);
    assert.doesNotMatch(text, /\binfra:[\w.-]+/, `${file} names an inventory entry`);
  }
});
