import * as amplifyPointer from "../deployers/amplify-pointer/pack.mjs";
import * as jenkinsPromote from "../deployers/jenkins-promote/pack.mjs";

export const DEPLOYERS = Object.freeze({ [jenkinsPromote.kind]: jenkinsPromote, [amplifyPointer.kind]: amplifyPointer });

const packs = (registry) => Object.values(registry);
const unique = (items) => [...new Set(items.filter(Boolean))];

export const deployerKinds = (registry = DEPLOYERS) => Object.keys(registry);
export const deployerOf = (kind, registry = DEPLOYERS) => (typeof kind === "string" && Object.hasOwn(registry, kind) ? registry[kind] : null);
export const packClassifiers = (registry = DEPLOYERS) => unique(packs(registry).map((pack) => pack.classify));
export const packPrograms = (registry = DEPLOYERS) => unique(packs(registry).flatMap((pack) => pack.programs ?? []));
export const packOwning = (argv, registry = DEPLOYERS) => packs(registry).find((pack) => pack.ownsArgv?.(argv)) ?? null;
export const packEnvHooks = (registry = DEPLOYERS) => unique(packs(registry).map((pack) => pack.childEnv));
export const targetFields = (registry = DEPLOYERS) => Object.assign({}, ...packs(registry).map((pack) => pack.fields));
export const packInfraSections = (registry = DEPLOYERS) => Object.assign({}, ...packs(registry).map((pack) => pack.infraSections ?? {}));
export const packAwsOperations = (registry = DEPLOYERS) => Object.assign({}, ...packs(registry).map((pack) => pack.awsOperations ?? {}));
export const packSecretReads = (registry = DEPLOYERS) => new Set(packs(registry).flatMap((pack) => pack.secretReads ?? []));
export const packSyncs = (registry = DEPLOYERS) => Object.assign({}, ...packs(registry).map((pack) => pack.syncs ?? {}));
export const packInfraPaths = (infra, registry = DEPLOYERS) => unique(packs(registry).map((pack) => pack.infraPaths)).flatMap((paths) => paths(infra));
