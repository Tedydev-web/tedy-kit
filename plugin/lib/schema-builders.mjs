export const string = (meaning, extra = {}) => ({ type: "string", meaning, ...extra });
export const list = (items, meaning, extra = {}) => ({ type: "list", items, meaning, ...extra });
export const object = (keys, meaning, extra = {}) => ({ type: "object", keys, meaning, ...extra });
export const mapOf = (values, meaning) => ({ type: "map", values, meaning });
export const VERIFY = "<verify[^>]*>";
export const infraRef = (meaning) => string(`${meaning}: infra:<name> of an entry in <profile>/infra.json`, { pattern: `^(?:infra:[\\w.-]+|${VERIFY})$` });
