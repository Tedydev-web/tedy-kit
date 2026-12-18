import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { redact } from "./secret-redact.mjs";
import { expandHome } from "./shell-segments.mjs";
import { sharedNames } from "./project-map-files.mjs";
import { check, toJsonSchema } from "./project-map-schema.mjs";
import { INFRA_SCHEMA, INFRA_SCHEMA_REF } from "./deploy-schema.mjs";
import { infraEntry, isObject, listOr, objectOr, RANK, refName, resolvedTiers, tierDowngrades, tierValue } from "./deploy-tiers.mjs";
import { deployerKinds, deployerOf, packInfraPaths, packInfraSections } from "./deployer-meta.mjs";

export const INFRA_FILE = "infra.json";
export { INFRA_SCHEMA_FILE, INFRA_SCHEMA_REF } from "./deploy-schema.mjs";
const SECTIONS = () => [...Object.keys(packInfraSections()), "ssh", "aws"];

export const infraJsonSchema = () => ({ $schema: "https://json-schema.org/draft/2020-12/schema", title: "tedy-kit infra inventory", ...toJsonSchema(INFRA_SCHEMA) });

const strings = (value, path) =>
  typeof value === "string"
    ? [[path, value]]
    : Array.isArray(value)
      ? value.flatMap((item, index) => strings(item, `${path}[${index}]`))
      : isObject(value)
        ? Object.entries(value).flatMap(([key, item]) => strings(item, path ? `${path}.${key}` : key))
        : [];

export const secretFindings = (value, path, owner) =>
  strings(value, path)
    .filter(([, text]) => redact(text) !== text)
    .map(([at]) => ({ status: "fail", path: at, detail: `looks like a secret value; ${owner} holds names and paths only` }));

export function validateInfra(infra) {
  const findings = [];
  check(INFRA_SCHEMA, infra, "", findings);
  return [...findings, ...secretFindings(infra, "", "infra.json")];
}

export function readInfra(profile) {
  const file = join(profile, INFRA_FILE);
  if (!existsSync(file)) return { file, infra: null };
  try {
    return { file, infra: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { file, infra: null, error: `${file} is not valid JSON (${error.message})` };
  }
}

export function infraPathChecks(infra) {
  const paths = [...packInfraPaths(infra), ["pass.root", infra?.pass?.root]];
  return paths.filter(([, path]) => typeof path === "string" && !existsSync(expandHome(path))).map(([at, path]) => ({ status: "warn", path: at, detail: `${expandHome(path)} does not exist on this machine` }));
}

const validZone = (zone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

export function deployGaps(map, infra, missing = "no infra.json in the profile") {
  const deploy = map?.deploy;
  if (!isObject(deploy)) return [];
  const gaps = [];
  const stop = (detail) => gaps.push({ role: "devops", ready: false, detail });
  const warn = (detail) => gaps.push({ role: "devops", ready: "gaps", detail });
  const environments = objectOr(deploy.environments);
  const known = (name) => typeof name === "string" && Object.hasOwn(environments, name);
  const targets = listOr(deploy.targets);
  const secrets = listOr(deploy.secrets);
  const unresolved = (ref, section, at, consequence) => {
    const name = refName(ref);
    if (name !== null && isObject(infra) && !infraEntry(infra, section, name)) stop(`${at} ${ref} is not an ${section} entry in infra.json, so ${consequence}`);
  };
  if (!isObject(infra) && strings(deploy, "").some(([, text]) => refName(text) !== null)) stop(`${missing}, so every infra:<name> resolves to tier prod and devops reaches no CI server, host or AWS profile`);
  if (deploy.timezone !== undefined && !validZone(deploy.timezone)) stop(`deploy.timezone ${deploy.timezone} is not an IANA time zone, so allowed_hours and freeze cannot be read`);
  for (const [name, environment] of Object.entries(environments)) {
    const at = `deploy.environments.${name}`;
    listOr(environment.hosts).forEach((ref, index) => {
      unresolved(ref, "ssh", `${at}.hosts[${index}]`, "it resolves to tier prod");
      const host = infraEntry(infra, "ssh", refName(ref));
      if (host && RANK[tierValue(host.tier)] > RANK[environment.tier]) warn(`${at} uses ${ref}, which is tier ${tierValue(host.tier)}, so ${name} resolves to tier ${tierValue(host.tier)}`);
    });
    unresolved(environment.aws, "aws", `${at}.aws`, "it resolves to tier prod");
    if ((environment.allowed_hours?.length || environment.freeze?.length) && deploy.timezone === undefined) stop(`${at} has allowed_hours or freeze but deploy.timezone is unset`);
  }
  const repos = new Set(listOr(map.repos).map((repo) => repo?.path));
  targets.forEach((target, index) => {
    const at = `deploy.targets[${index}]`;
    if (!repos.has(target.repo)) stop(`${at}.repo ${target.repo} is in no repos[] entry`);
    const pack = deployerOf(target.kind);
    if (!pack) stop(`${at}.kind ${target.kind} is not an installed deployer pack (${deployerKinds().join(", ")}), so promote and status cannot run for ${target.name}`);
    for (const gap of pack?.gaps(target, at, infra) ?? []) stop(gap);
    const absent = (pack?.needs ?? []).filter((key) => target[key] === undefined);
    if (absent.length) stop(`${at} is a${/^[aeiou]/.test(target.kind) ? "n" : ""} ${target.kind} with no ${absent.join(", ")}; promote and status cannot run for ${target.name}`);
    for (const [value, environment] of Object.entries(objectOr(target.envs))) if (!known(environment)) stop(`${at}.envs.${value} ${environment} is not a deploy.environments key, so that value resolves to tier prod`);
  });
  const names = new Set(targets.map((target) => target.name));
  const root = isObject(infra) && typeof infra.pass?.root === "string" ? expandHome(infra.pass.root) : null;
  if (isObject(infra) && !root && secrets.length) warn("deploy.secrets name pass: sources, but infra.json has no pass.root");
  secrets.forEach((secret, index) => {
    const at = `deploy.secrets[${index}]`;
    if (!names.has(secret.target)) stop(`${at}.target ${secret.target} is not a deploy.targets name`);
    if (!known(secret.env)) stop(`${at}.env ${secret.env} is not a deploy.environments key`);
    unresolved(secret.aws, "aws", `${at}.aws`, "the sync has no account to write to");
    if (root && secret.source.startsWith("pass:") && !existsSync(join(root, secret.source.slice("pass:".length)))) warn(`${at}.source ${secret.source} is not in the pass store on this machine`);
  });
  listOr(deploy.health).forEach((probe, index) => {
    if (!known(probe.env)) stop(`deploy.health[${index}].env ${probe.env} is not a deploy.environments key`);
  });
  const verify = strings(deploy, "deploy").filter(([, text]) => text.includes("<verify"));
  if (verify.length) warn(`${verify.length} value${verify.length === 1 ? "" : "s"} still <verify>: ${verify.map(([at]) => at).join(", ")}; devops will not write through them`);
  return gaps;
}

const refsOf = (deploy) =>
  [
    ...Object.values(objectOr(deploy.environments)).flatMap((environment) => [...listOr(environment?.hosts).map((ref) => ["ssh", ref]), ["aws", environment?.aws]]),
    ...listOr(deploy.targets).flatMap((target) => deployerOf(target?.kind)?.refs(target) ?? []),
    ...listOr(deploy.secrets).map((secret) => ["aws", secret?.aws]),
  ].map(([section, ref]) => `${section} ${refName(ref)}`);

export function unusedInfra(maps, infra) {
  if (!isObject(infra)) return [];
  const used = new Set(maps.filter((map) => isObject(map) && isObject(map.deploy)).flatMap((map) => refsOf(map.deploy)));
  return SECTIONS().flatMap((section) => Object.keys(objectOr(infra[section])).map((name) => `${section} ${name}`)).filter((entry) => !used.has(entry));
}

function tierRecord(file, map, inventory, ready, state) {
  const record = join(state, "deploy-tiers", `${basename(file).replace(/\.(json|md)$/, "")}.json`);
  const now = resolvedTiers(inventory, map.name);
  let before = null;
  if (existsSync(record)) {
    try {
      before = JSON.parse(readFileSync(record, "utf8"));
    } catch (error) {
      return { check: "deploy tiers", status: "warn", detail: `${record} is not valid JSON (${error.message}); delete it to record the current tiers` };
    }
  }
  const lowered = tierDowngrades(before, now);
  if (lowered.length) return { check: "deploy tiers", status: "warn", detail: `${lowered.map((change) => `${change.key} was ${change.from}, now ${change.to}`).join("; ")}; if this was intended, delete ${record} to accept the new tiers` };
  if (ready) {
    mkdirSync(dirname(record), { recursive: true });
    writeFileSync(record, `${JSON.stringify(now, null, 2)}\n`);
  }
  return null;
}

export function deployDoctor({ file, map }, { maps, profile, state }) {
  const results = secretFindings(map.deploy, "deploy", "the map").map((finding) => ({ check: `secret ${finding.path}`, status: finding.status, detail: finding.detail }));
  const { infra, error } = readInfra(profile);
  const gaps = deployGaps(map, infra, error);
  const count = (value, word) => `${value.length} ${word}${value.length === 1 ? "" : "s"}`;
  if (!gaps.length) results.push({ check: "deploy", status: "ok", detail: `${count(Object.keys(objectOr(map.deploy.environments)), "environment")}, ${count(listOr(map.deploy.targets), "target")}, ${count(listOr(map.deploy.secrets), "secret pair")}; infra.json resolves every reference` });
  const others = maps.map((entry) => entry.map);
  const shared = sharedNames(maps.filter((entry) => entry.map?.name === map.name));
  if (shared.length) results.push({ check: "map name", status: "fail", detail: `${shared[0]}; rename one, since <map>/<environment> and the tiers read the map by name` });
  const unused = unusedInfra(others, infra);
  if (unused.length) results.push({ check: "infra unused", status: "warn", detail: `${unused.join(", ")}; no map refers to ${unused.length === 1 ? "it" : "them"}` });
  const tiers = tierRecord(file, map, { maps: others, infra }, gaps.every((gap) => gap.ready !== false), state);
  if (tiers) results.push(tiers);
  return { results, gaps };
}
