import { createServer } from "node:http";

export const FAKE_USER = "fake-ci-user";
export const FAKE_TOKEN = "fake-api-token-0f9e8d7c6b5a";
const FILE_CLASS = "org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl";
const CREDENTIAL = /^((?:\/job\/[^/]+)*)\/credentials\/store\/(system|folder)\/domain\/_\/credential\/([^/]+)\/config\.xml$/;

export function fakeCredentials({ id = "shop-api-env-dev", fileName = ".env", description = "API env & keys <dev>", kind = FILE_CLASS, folder = null } = {}) {
  return { id, kind, fileName, description, scope: "GLOBAL", bytes: "OLD", folder };
}

const storeKey = (folder, id) => `${folder ?? ""}\n${id}`;

export function startFakeJenkins({ builds = {}, credentials = [], crumb = true, queueLocation = null, queueWaits = 1 } = {}) {
  const requests = [];
  const store = new Map(credentials.map((credential) => [credential.folder ? storeKey(credential.folder, credential.id) : credential.id, { ...credential }]));
  const queue = new Map();
  let next = 7;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const { pathname, searchParams } = new URL(request.url, "http://fake");
      requests.push({ method: request.method, path: pathname, query: Object.fromEntries(searchParams), headers: request.headers, body });
      const send = (status, payload, headers = {}) => {
        response.writeHead(status, { "content-type": typeof payload === "string" ? "application/xml" : "application/json", ...headers });
        response.end(typeof payload === "string" ? payload : JSON.stringify(payload ?? {}));
      };
      if (request.headers.authorization !== `Basic ${Buffer.from(`${FAKE_USER}:${FAKE_TOKEN}`).toString("base64")}`) return send(401, { error: "unauthorized" });
      if (pathname === "/crumbIssuer/api/json") return crumb ? send(200, { crumbRequestField: "Jenkins-Crumb", crumb: "fake-crumb-1" }, { "set-cookie": "JSESSIONID.fake=session-1; Path=/; HttpOnly" }) : send(404, {});
      if (request.method === "POST" && crumb && (request.headers["jenkins-crumb"] !== "fake-crumb-1" || !String(request.headers.cookie).includes("JSESSIONID.fake=session-1"))) return send(403, { error: "No valid crumb was included in the request" });
      const job = pathname.match(/^((?:\/job\/[^/]+)+)\/(api\/json|buildWithParameters)$/);
      if (job) {
        const name = [...job[1].matchAll(/\/job\/([^/]+)/g)].map((match) => decodeURIComponent(match[1])).join("/");
        if (!(name in builds)) return send(404, {});
        if (job[2] === "api/json" && request.method === "GET") return send(200, { builds: builds[name].map((build) => ({ _class: "hudson.model.FreeStyleBuild", number: build.number, result: build.result, building: false, actions: [{ _class: "hudson.model.ParametersAction", parameters: Object.entries(build.parameters ?? {}).map(([key, value]) => ({ name: key, value })) }, {}, ...(build.revisions ?? []).map((revision) => ({ _class: "hudson.plugins.git.util.BuildData", lastBuiltRevision: { SHA1: revision.sha }, remoteUrls: revision.remotes }))] })) });
        if (job[2] === "buildWithParameters" && request.method === "POST") {
          const item = next++;
          queue.set(item, { polls: 0, parameters: Object.fromEntries(new URLSearchParams(body)) });
          return send(201, "", { location: queueLocation ?? `http://${request.headers.host}/queue/item/${item}/` });
        }
      }
      const queued = pathname.match(/^\/queue\/item\/(\d+)\/api\/json$/);
      if (queued && queue.has(Number(queued[1]))) {
        const item = queue.get(Number(queued[1]));
        item.polls += 1;
        return send(200, item.polls > queueWaits ? { executable: { number: 42, url: `http://${request.headers.host}/job/x/42/` } } : { executable: null, why: "Waiting for next available executor" });
      }
      const credential = pathname.match(CREDENTIAL);
      if (credential && (credential[2] === "folder") === Boolean(credential[1])) {
        const folder = credential[1] ? [...credential[1].matchAll(/\/job\/([^/]+)/g)].map((match) => decodeURIComponent(match[1])).join("/") : null;
        const id = decodeURIComponent(credential[3]);
        const stored = store.get(folder ? storeKey(folder, id) : id);
        if (!stored) return send(404, "");
        if (request.method === "GET") return send(200, `<${stored.kind} plugin="plain-credentials@1.8">\n  <scope>${stored.scope}</scope>\n  <id>${stored.id}</id>\n  <description>${stored.description.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</description>\n  <fileName>${stored.fileName}</fileName>\n  <secretBytes>\n    <secret-redacted/>\n  </secretBytes>\n</${stored.kind}>`);
        if (request.method === "POST") {
          stored.posted = body;
          stored.bytes = Buffer.from(body.match(/<secretBytes>([^<]*)<\/secretBytes>/)?.[1] ?? "", "base64").toString("utf8");
          return send(200, "");
        }
      }
      return send(404, {});
    });
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}`, requests, store, queue, close: () => new Promise((closed) => server.close(closed)) })));
}
