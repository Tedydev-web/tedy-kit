import * as none from "../trackers/none/adapter.mjs";
import * as openproject from "../trackers/openproject/adapter.mjs";
import * as github from "../trackers/github/adapter.mjs";

export const TRACKERS = Object.freeze({ openproject, github });
export const NO_TRACKER = none;

export const registeredTypes = (registry = TRACKERS) => Object.keys(registry);

export function trackerOf(map, registry = TRACKERS) {
  const tracker = map?.tracker;
  if (!tracker) return NO_TRACKER;
  const registered = registeredTypes(registry).join(", ");
  if (!tracker.type) throw new Error(`the map's tracker has no type; registered: ${registered}`);
  const adapter = registry[tracker.type];
  if (!adapter) throw new Error(`unsupported tracker ${tracker.type}; registered: ${registered}`);
  return adapter;
}

export const trackerWriters = (registry = TRACKERS) => Object.values(registry).filter((adapter) => adapter.cli);
export const trackersWithToken = (registry = TRACKERS) => Object.values(registry).filter((adapter) => adapter.token);
