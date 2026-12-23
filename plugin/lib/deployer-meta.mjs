import * as amplifyPointer from "../deployers/amplify-pointer/meta.mjs";
import * as jenkinsMultibranch from "../deployers/jenkins-multibranch/meta.mjs";
import * as jenkinsPromote from "../deployers/jenkins-promote/meta.mjs";

export const DEPLOYER_META = Object.freeze({ [jenkinsPromote.kind]: jenkinsPromote, [jenkinsMultibranch.kind]: jenkinsMultibranch, [amplifyPointer.kind]: amplifyPointer });

const metas = (registry) => Object.values(registry);
const unique = (items) => [...new Set(items.filter(Boolean))];

export const deployerKinds = (registry = DEPLOYER_META) => Object.keys(registry);
export const deployerOf = (kind, registry = DEPLOYER_META) => (typeof kind === "string" && Object.hasOwn(registry, kind) ? registry[kind] : null);
export const targetFields = (registry = DEPLOYER_META) => Object.assign({}, ...metas(registry).map((meta) => meta.fields));
export const packInfraSections = (registry = DEPLOYER_META) => Object.assign({}, ...metas(registry).map((meta) => meta.infraSections ?? {}));
export const packSyncKinds = (registry = DEPLOYER_META) => unique(metas(registry).flatMap((meta) => meta.syncKinds ?? []));
export const packInfraPaths = (infra, registry = DEPLOYER_META) => unique(metas(registry).map((meta) => meta.infraPaths)).flatMap((paths) => paths(infra));
