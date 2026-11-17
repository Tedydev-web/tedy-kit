export const RANK = Object.freeze({ dev: 0, staging: 1, prod: 2 });

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const objectOr = (value) => (isObject(value) ? value : {});
export const listOr = (value) => (Array.isArray(value) ? value : []);
export const tierValue = (tier) => (typeof tier === "string" && Object.hasOwn(RANK, tier) ? tier : "prod");
const highest = (tiers) => tiers.map(tierValue).reduce((top, tier) => (RANK[tier] > RANK[top] ? tier : top), "dev");
export const refName = (ref) => (typeof ref === "string" && /^infra:[\w.-]+$/.test(ref) ? ref.slice("infra:".length) : null);

export function infraEntry(infra, section, name) {
  const entries = isObject(infra) ? infra[section] : null;
  return typeof name === "string" && isObject(entries) && Object.hasOwn(entries, name) && isObject(entries[name]) ? entries[name] : null;
}

const deployOf = (map) => objectOr(isObject(map) ? map.deploy : null);
const environmentsOf = (map) => objectOr(deployOf(map).environments);
const targetsOf = (map) => listOr(deployOf(map).targets).filter(isObject);
const declaredHostTier = (infra, name) => tierValue(infraEntry(infra, "ssh", name)?.tier);

function environmentTier(map, infra, name) {
  const environments = environmentsOf(map);
  const environment = typeof name === "string" && Object.hasOwn(environments, name) ? environments[name] : null;
  if (!isObject(environment)) return "prod";
  const hosts = environment.hosts === undefined ? [] : Array.isArray(environment.hosts) ? environment.hosts.map((ref) => declaredHostTier(infra, refName(ref))) : ["prod"];
  return highest([environment.tier, ...hosts]);
}

function targetTier(map, infra, name, value) {
  const envs = objectOr(targetsOf(map).find((target) => target.name === name)?.envs);
  return typeof value === "string" && Object.hasOwn(envs, value) ? environmentTier(map, infra, envs[value]) : "prod";
}

function userTiers(maps, infra, section, name) {
  const ref = `infra:${name}`;
  return maps.flatMap((map) => [
    ...Object.entries(environmentsOf(map))
      .filter(([, environment]) => isObject(environment) && (section === "ssh" ? listOr(environment.hosts).includes(ref) : environment.aws === ref))
      .map(([environment]) => environmentTier(map, infra, environment)),
    ...(section === "aws" ? listOr(deployOf(map).secrets).filter((secret) => isObject(secret) && secret.aws === ref).map((secret) => environmentTier(map, infra, secret.env)) : []),
  ]);
}

function hostTier(maps, infra, name) {
  return highest([declaredHostTier(infra, name), ...userTiers(maps, infra, "ssh", name)]);
}

function profileTier(maps, infra, name) {
  const tiers = infraEntry(infra, "aws", name) ? userTiers(maps, infra, "aws", name) : [];
  return tiers.length ? highest(tiers) : "prod";
}

export function tierOf(inventory, ref) {
  const maps = listOr(isObject(inventory) ? inventory.maps : null).filter(isObject);
  const infra = isObject(inventory) ? inventory.infra : null;
  if (!isObject(ref)) return "prod";
  if (typeof ref.host === "string") return hostTier(maps, infra, ref.host);
  if (typeof ref.profile === "string") return profileTier(maps, infra, ref.profile);
  const map = maps.find((candidate) => candidate.name === ref.map);
  if (!map) return "prod";
  if (typeof ref.environment === "string") return environmentTier(map, infra, ref.environment);
  if (typeof ref.target === "string") return targetTier(map, infra, ref.target, ref.env);
  return "prod";
}

export function resolvedTiers(inventory, mapName) {
  const map = listOr(isObject(inventory) ? inventory.maps : null).find((candidate) => isObject(candidate) && candidate.name === mapName);
  if (!map) return {};
  const record = {};
  for (const environment of Object.keys(environmentsOf(map))) record[`environment ${environment}`] = tierOf(inventory, { map: mapName, environment });
  for (const target of targetsOf(map)) {
    if (typeof target.name !== "string") continue;
    for (const env of Object.keys(objectOr(target.envs))) record[`target ${target.name} ${env}`] = tierOf(inventory, { map: mapName, target: target.name, env });
  }
  const infra = isObject(inventory) ? inventory.infra : null;
  const hosts = new Set([...Object.values(environmentsOf(map)).flatMap((environment) => listOr(environment?.hosts).map(refName).filter(Boolean)), ...Object.keys(objectOr(objectOr(infra).ssh))]);
  for (const host of hosts) record[`host ${host}`] = tierOf(inventory, { host });
  for (const profile of Object.keys(objectOr(objectOr(infra).aws))) record[`profile ${profile}`] = tierOf(inventory, { profile });
  return record;
}

export function tierDowngrades(before, after) {
  return Object.entries(objectOr(before)).flatMap(([key, from]) => {
    const was = tierValue(from);
    const now = tierValue(Object.hasOwn(objectOr(after), key) ? after[key] : "prod");
    return RANK[now] < RANK[was] ? [{ key, from: was, to: now }] : [];
  });
}
