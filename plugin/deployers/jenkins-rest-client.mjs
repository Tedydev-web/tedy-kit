import { readFileSync } from "node:fs";

const USER_COLUMNS = ["user", "username", "userid", "login"];
const TOKEN_COLUMNS = ["token", "apitoken", "password"];
const FILE_CREDENTIAL = "org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl";
const BUILDS_SEEN = 50;

export const CREDENTIAL_COLUMNS = { user: USER_COLUMNS, token: TOKEN_COLUMNS };

export function csvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      rows.push([...row, field]);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length) rows.push([...row, field]);
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

const column = (header, names) => header.findIndex((cell) => names.includes(cell.toLowerCase().replace(/[^a-z0-9]/g, "")));

export function readCredentials(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { failure: `the Jenkins credentials file ${file} could not be read (${error.code ?? error.message})` };
  }
  const [header = [], ...rows] = csvRows(text);
  const user = column(header, USER_COLUMNS);
  const token = column(header, TOKEN_COLUMNS);
  if (user === -1 || token === -1) return { failure: `the header row of ${file} (${header.length} columns) names no ${user === -1 ? "user" : "token"} column; the client reads a user column (${USER_COLUMNS.join(", ")}) and a token column (${TOKEN_COLUMNS.join(", ")}), compared without case, spaces or punctuation` };
  if (rows.length !== 1) return { failure: `${file} holds ${rows.length} data rows under its header; keep exactly one user and token` };
  const values = { user: rows[0][user]?.trim() ?? "", token: rows[0][token]?.trim() ?? "" };
  return values.user && values.token ? values : { failure: `${file} has an empty ${values.user ? "token" : "user"} cell` };
}

export const jobName = (job) => String(job).split("/").filter(Boolean).join("/");

const SCHEME = /^[a-z][\w+.-]*:\/\//i;

function hostAndPath(text) {
  if (SCHEME.test(text)) {
    try {
      const url = new URL(text);
      return `${url.hostname}/${url.pathname.replace(/^\/+/, "")}`;
    } catch {
      return null;
    }
  }
  const colon = text.indexOf(":");
  if (colon === -1 || text.slice(0, colon).includes("/")) return text;
  return `${text.slice(text.lastIndexOf("@", colon) + 1, colon)}/${text.slice(colon + 1).replace(/^\/+/, "")}`;
}

export function repoKey(url) {
  const key = hostAndPath(String(url).trim());
  return key ? key.replace(/\/+$/, "").replace(/\.git$/, "").toLowerCase() : null;
}

export const jobPath = (job) => jobName(job).split("/").filter(Boolean).map((part) => `/job/${encodeURIComponent(part)}`).join("");

export const credentialStores = (jobs = []) => [
  ...new Set(
    jobs.flatMap((job) => {
      const parts = jobName(job).split("/").filter(Boolean);
      return parts.map((_, index) => `${jobPath(parts.slice(0, parts.length - index).join("/"))}/credentials/store/folder`);
    }),
  ),
  "/credentials/store/system",
];

const escapeXml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const unescapeXml = (text) => String(text).replace(/&(lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));|&amp;/gi, (entity, name, decimal, hex) => (entity === "&amp;" ? "&" : decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : { lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()]));
const rootOf = (xml) => xml.replace(/^\s*<\?xml[^>]*\?>/, "").match(/^\s*<([\w.$-]+)/)?.[1] ?? null;
const childText = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>|<${tag}(?:\\s[^>]*)?/>`));
  return match ? unescapeXml(match[1] ?? "") : null;
};

const parametersOf = (build) =>
  Object.fromEntries(
    (Array.isArray(build?.actions) ? build.actions : [])
      .flatMap((action) => (Array.isArray(action?.parameters) ? action.parameters : []))
      .filter((parameter) => typeof parameter?.name === "string")
      .map((parameter) => [parameter.name, parameter.value]),
  );

const revisionsOf = (build) =>
  (Array.isArray(build?.actions) ? build.actions : [])
    .filter((action) => typeof action?.lastBuiltRevision?.SHA1 === "string")
    .map((action) => ({ sha: action.lastBuiltRevision.SHA1, remotes: (Array.isArray(action.remoteUrls) ? action.remoteUrls : []).map(repoKey).filter(Boolean) }));

export function jenkinsClient({ url, credentialsFile, fetch = globalThis.fetch, pollMs = 1000, waitMs = 120_000 }) {
  const base = new URL(String(url).replace(/\/+$/, ""));
  const root = base.href.replace(/\/+$/, "");
  const rootPath = base.pathname.replace(/\/+$/, "");
  let auth = null;
  let crumb;

  const authorization = () => {
    if (!auth) {
      const read = readCredentials(credentialsFile);
      if (read.failure) throw new Error(read.failure);
      auth = `Basic ${Buffer.from(`${read.user}:${read.token}`).toString("base64")}`;
    }
    return auth;
  };

  async function call(path, { method = "GET", body, type, extra = {} } = {}) {
    let response;
    try {
      response = await fetch(`${root}${path}`, { method, body, redirect: "error", headers: { authorization: authorization(), ...(type && { "content-type": type }), ...extra } });
    } catch (error) {
      throw new Error(`${method} ${path.replace(/\?.*$/, "")} on ${root} failed (${error.cause?.code ?? error.message})`);
    }
    return response;
  }

  async function ok(path, options) {
    const response = await call(path, options);
    if (!response.ok) throw new Error(`${options?.method ?? "GET"} ${path.replace(/\?.*$/, "")} on ${root} answered ${response.status}`);
    return response;
  }

  async function crumbHeaders() {
    if (crumb === undefined) {
      const response = await call("/crumbIssuer/api/json");
      if (response.status === 404) crumb = {};
      else if (!response.ok) throw new Error(`GET /crumbIssuer/api/json on ${root} answered ${response.status}`);
      else {
        const issued = await response.json();
        const cookie = (response.headers.getSetCookie?.() ?? []).map((line) => line.split(";")[0]).join("; ");
        crumb = { [issued.crumbRequestField]: issued.crumb, ...(cookie && { cookie }) };
      }
    }
    return crumb;
  }

  const post = async (path, body, type) => ok(path, { method: "POST", body, type, extra: await crumbHeaders() });

  async function builds(job) {
    const response = await ok(`${jobPath(job)}/api/json?tree=${encodeURIComponent(`builds[number,result,building,actions[parameters[name,value],lastBuiltRevision[SHA1],remoteUrls]]{0,${BUILDS_SEEN}}`)}`);
    const data = await response.json();
    return (Array.isArray(data?.builds) ? data.builds : []).map((build) => ({ number: build.number, result: build.result ?? null, building: Boolean(build.building), parameters: parametersOf(build), revisions: revisionsOf(build) }));
  }

  async function lastBuild(job, filters) {
    const found = (await builds(job)).find((build) => build.result === "SUCCESS" && Object.entries(filters).every(([name, value]) => String(build.parameters[name]) === String(value)));
    return found ?? null;
  }

  async function build(job, parameters) {
    const response = await post(`${jobPath(job)}/buildWithParameters`, new URLSearchParams(parameters).toString(), "application/x-www-form-urlencoded");
    const location = response.headers.get("location");
    if (!location) throw new Error(`POST ${jobPath(job)}/buildWithParameters on ${root} named no queue item`);
    const queuePath = new URL(location, `${root}/`).pathname.replace(/\/+$/, "");
    if (!queuePath.startsWith(`${rootPath}/queue/item/`)) throw new Error(`the queue item ${queuePath} is not under ${root}/queue/item/`);
    const relative = queuePath.slice(rootPath.length);
    const until = Date.now() + waitMs;
    for (;;) {
      const item = await (await ok(`${relative}/api/json`)).json();
      if (item?.cancelled) return { queue: relative, cancelled: true };
      if (Number.isInteger(item?.executable?.number)) return { queue: relative, number: item.executable.number };
      if (Date.now() >= until) return { queue: relative, waiting: item?.why ?? "still queued" };
      await new Promise((done) => setTimeout(done, pollMs));
    }
  }

  async function credentialIn(id, jobs) {
    const paths = credentialStores(jobs).map((store) => `${store}/domain/_/credential/${encodeURIComponent(id)}/config.xml`);
    if (paths.length === 1) return { path: paths[0], current: await (await ok(paths[0])).text() };
    const found = [];
    for (const path of paths) {
      const response = await call(path);
      if (response.status === 404) continue;
      if (!response.ok) throw new Error(`GET ${path} on ${root} answered ${response.status}`);
      found.push({ path, current: await response.text() });
    }
    if (found.length === 1) return found[0];
    throw new Error(found.length ? `credential ${id} is in ${found.length} stores (${found.map((store) => store.path).join(", ")}), so the one Jenkins resolves is unknown; nothing was written` : `credential ${id} is in none of the stores tried (${paths.join(", ")}); nothing was written`);
  }

  async function updateSecretFile(id, content, { jobs = [] } = {}) {
    const { path, current } = await credentialIn(id, jobs);
    const kind = rootOf(current);
    if (kind !== FILE_CREDENTIAL) throw new Error(`credential ${id} is ${kind ?? "not XML"}, not a secret file credential`);
    const fileName = childText(current, "fileName");
    if (!fileName) throw new Error(`credential ${id} names no fileName`);
    const fields = { scope: childText(current, "scope") ?? "GLOBAL", id, description: childText(current, "description") ?? "", fileName };
    const xml = `<${FILE_CREDENTIAL}>\n${Object.entries(fields).map(([tag, value]) => `  <${tag}>${escapeXml(value)}</${tag}>`).join("\n")}\n  <secretBytes>${Buffer.from(content, "utf8").toString("base64")}</secretBytes>\n</${FILE_CREDENTIAL}>\n`;
    await post(path, xml, "application/xml");
    const after = await (await ok(path)).text();
    if (rootOf(after) !== FILE_CREDENTIAL || childText(after, "fileName") !== fileName) throw new Error(`credential ${id} did not read back as the secret file ${fileName}`);
    return { id, fileName };
  }

  return { builds, lastBuild, build, updateSecretFile };
}
