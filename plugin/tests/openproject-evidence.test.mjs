import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { CLI_CAPABILITIES } from "../lib/cli-registry.mjs";
import { evaluate } from "../gates/tracker-token-gate.mjs";
import { testerShellVerdict } from "../gates/tester-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";

const script = new URL("../scripts/openproject.mjs", import.meta.url).pathname;
const base = "/api/v3/work_packages/71";
const attachment = (id, extra = {}) => ({ id, fileName: id + ".log", contentType: "text/plain", _links: { container: { href: base } }, ...extra });
const page = (elements, total = elements.length) => ({ total, _embedded: { elements } });
const content = (id) => "/api/v3/attachments/" + id + "/content";

async function fixture(t) {
  const home = tempDir("tedy-op-evidence-");
  const calls = [];
  const wp = { id: 71, subject: "Focus", updatedAt: "2026-01-01", _links: { status: { title: "New" } } };
  const routes = new Map([[base, wp], ...["attachments", "activities", "file_links", "relations"].map((name) => [base + "/" + name, page([])])]);
  const server = createServer((req, res) => {
    calls.push(req.url);
    if (req.method !== "GET" || req.headers.authorization !== "Basic " + Buffer.from("apikey:fake-test").toString("base64")) return res.writeHead(401).end();
    const handler = routes.get(req.url);
    if (!handler) return res.writeHead(404).end();
    if (typeof handler === "function") return handler(res);
    res.setHeader("Content-Type", "application/hal+json");
    res.end(JSON.stringify(handler));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  mkdirSync(join(home, ".config", "op"), { recursive: true });
  writeFileSync(join(home, ".config", "op", "config.json"), JSON.stringify({ url: "http://127.0.0.1:" + server.address().port, token: "fake-" + "test" }));
  const cli = (...args) => promisify(execFile)(process.execPath, [script, ...args], { cwd: home, env: { ...process.env, TMPDIR: home, HOME: home } });
  const read = async (...args) => JSON.parse((await cli("evidence", "71", ...args)).stdout);
  return { home, wp, routes, calls, read, cli };
}

test("one role read combines Files, body, fields, comment pages, history and relations with stable locators", async (t) => {
  const { wp, routes, calls, read } = await fixture(t);
  wp.description = { raw: 'Goal\n<img src="' + content(2) + '">', html: '<a href="/attachments/2/x">x</a>' };
  wp.customField7 = { raw: "[trace](" + content(2) + ")" };
  routes.set(base + "/attachments", page([attachment(2), attachment(3), attachment(4)]));
  routes.set(base + "/activities", page([{ id: 10, details: [{ raw: "File 4.log added" }] }], 2));
  routes.set(base + "/activities?offset=2", page([{ id: 11, comment: { html: '<video><source src="' + content(3) + '"></video>' } }], 2));
  routes.set(base + "/relations", page([{ id: 8, type: "blocks", _links: { to: { href: "/api/v3/work_packages/77" } } }]));
  for (const id of [2, 3, 4]) routes.set(content(id), (res) => res.setHeader("Content-Type", "text/plain").end("trace"));
  const data = await read();
  assert.equal(data.task.updatedAt, wp.updatedAt);
  assert.equal(data.task.status, "New");
  assert.equal(data.activities.length, 2);
  assert.equal(data.relations[0].to, 77);
  assert.deepEqual(data.gaps, []);
  assert.deepEqual(data.files.map((f) => f.id), [2, 3, 4]);
  const [body, comment, history] = data.files;
  assert.ok(body.sources.includes("description:2"));
  assert.ok(body.sources.includes("customField7:1"));
  assert.ok(comment.sources.includes("activity/11/comment.html:1"));
  assert.ok(history.sources.includes("activity/10/detail/1:1"));
  assert.equal(calls.filter((p) => p === content(2)).length, 1);
  assert.equal(body.text, "trace");
  assert.ok(CLI_CAPABILITIES["openproject.mjs"].readVerbs.includes("evidence"));
});

test("inventory never reads bytes, scoped retries ignore foreign and missing references, storage links stay local", async (t) => {
  const { wp, routes, calls, read, cli } = await fixture(t);
  wp.description = { raw: content(5) + " https://example.invalid/screen.mp4?sig=private-value" };
  routes.set(base + "/file_links", page([{ id: 33, originData: { name: "cloud.png" } }]));
  routes.set(base + "/attachments", page([attachment(2), attachment(6, { _links: { container: { href: base + "0" } } })]));
  routes.set(content(2), (res) => res.setHeader("Content-Type", "text/plain").end("trace"));
  const inventory = await read("--inventory");
  assert.ok(!calls.some((p) => p.endsWith("/content")));
  assert.equal(inventory.fileLinks[0].id, 33);
  assert.doesNotMatch(JSON.stringify(inventory), /private-value/);
  assert.match(JSON.stringify(inventory.gaps), /5/);
  assert.match(JSON.stringify(inventory.gaps), /6/);
  assert.match(JSON.stringify(inventory.gaps), /external/);
  await read("--only", "2");
  assert.deepEqual(calls.filter((p) => p.endsWith("/content")), [content(2)]);
  await assert.rejects(read("--only", "5"), /not available/);
  await assert.rejects(read("--at", "0"), /--only/);
  await assert.rejects(read("--apply"), /option/);
  await assert.rejects(cli("get", content(2)), /evidence/);
});

test("partial access retains embedded files and reports failed reads without following redirects or printing secrets", async (t) => {
  const { wp, routes, calls, read } = await fixture(t);
  wp._embedded = { attachments: page([attachment(2), attachment(3), attachment(4), attachment(5, { fileSize: 1000000000 }), attachment(6, { digest: { algorithm: "md5", hash: "bad" } }), attachment(7, { fileSize: 50 })]) };
  routes.set(base + "/attachments", (res) => res.writeHead(403).end("private-value"));
  routes.set(base + "/activities", (res) => res.writeHead(403).end("private-value"));
  routes.set(content(2), (res) => res.writeHead(302, { location: "/leak?sig=private-value" }).end());
  routes.set(content(3), (res) => res.writeHead(200, { "content-type": "text/html" }).end("private-value"));
  routes.set(content(4), (res) => res.writeHead(403).end("private-value"));
  for (const id of [6, 7]) routes.set(content(id), (res) => res.setHeader("Content-Type", "text/plain").end("trace"));
  const data = await read();
  assert.match(JSON.stringify(data.gaps), /activities.*403/);
  for (const [i, pattern] of [/redirect/, /type/, /403/, /limit/, /digest/, /size/].entries()) assert.match(data.files[i].error, pattern);
  assert.doesNotMatch(JSON.stringify(data), /private-value/);
  assert.ok(!calls.some((p) => p.startsWith("/leak") || p === content(5)));
});

test("empty and incomplete collections are distinct, foreign activities and pagination URLs are never trusted", async (t) => {
  const { routes, calls, read } = await fixture(t);
  assert.deepEqual((await read()).gaps, []);
  routes.set(base + "/activities", { ...page([{ id: 9, comment: { raw: "foreign" }, _links: { workPackage: { href: base + "1" } } }], 2), _links: { nextByOffset: { href: "https://example.invalid/secret" } } });
  const data = await read();
  assert.match(JSON.stringify(data.gaps), /activities/);
  assert.deepEqual(data.activities, []);
  assert.ok(!calls.some((p) => p.includes("secret")));
});

test("MP4 from Files yields private timestamped previews and targeted seeks, never a claimed observation", async (t) => {
  const { routes, read, home } = await fixture(t);
  for (const tool of ["ffmpeg", "ffprobe"]) if (spawnSync(tool, ["-version"]).error?.code === "ENOENT") return t.skip(tool + " unavailable");
  const video = join(home, "clip.mp4");
  const encode = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=64x64:d=2", "-threads", "1", "-c:v", "mpeg4", video]);
  assert.equal(encode.status, 0, String(encode.stderr));
  const bytes = readFileSync(video);
  routes.set(base + "/attachments", page([attachment(12, { fileName: "../../bad.mp4", contentType: "video/mp4", fileSize: bytes.length, digest: { algorithm: "md5", hash: createHash("md5").update(bytes).digest("hex") } })]));
  routes.set(content(12), (res) => res.setHeader("Content-Type", "video/mp4").end(bytes));
  const data = await read();
  assert.deepEqual(data.gaps, []);
  assert.equal(statSync(data.directory).mode & 0o777, 0o700);
  assert.ok(data.files[0].frames.length >= 3);
  for (const { path, seconds } of data.files[0].frames) {
    assert.ok(path.startsWith(data.directory + "/12-"));
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(readFileSync(path).subarray(1, 4).toString(), "PNG");
    assert.ok(seconds >= 0 && seconds < 2);
  }
  const target = await read("--only", "12", "--at", "0.5");
  assert.deepEqual(target.files[0].frames.map((f) => f.seconds), [0.5]);
  assert.match((await read("--only", "12", "--at", "20")).files[0].error, /duration/);
});

test("the default read in the reference passes the token and tester gates without granting reviewer access", async () => {
  const reference = readFileSync(new URL("../trackers/openproject/reference.md", import.meta.url), "utf8");
  assert.match(reference, /Read one work item .*openproject\.mjs evidence <id>/);
  const command = "node " + script + " evidence 71";
  assert.equal(evaluate({ command }, "tracker.invalid"), null);
  assert.equal((await testerShellVerdict(command)).decision, "allow");
  assert.equal(reviewerVerdict(command, process.cwd()).decision, "deny");
});

test("a PNG shared across comments is saved once, and a stale embedded file is never requested", async (t) => {
  const { wp, calls, routes, read } = await fixture(t);
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const item = attachment(8, { contentType: "image/png", fileName: "../image.png" });
  wp._embedded = { attachments: page([item, attachment(5)]) };
  routes.set(base + "/attachments", page([item]));
  routes.set(base + "/activities", page([1, 2].map((id) => ({ id, comment: { raw: "![bug](" + content(8) + "?sig=private-value)" } }))));
  routes.set(content(8), (res) => {
    wp.updatedAt = "2026-01-02";
    res.setHeader("Content-Type", "image/png").end(bytes);
  });
  const data = await read();
  assert.deepEqual(data.files[0].sources, ["Files", "activity/1/comment:1", "activity/2/comment:1"]);
  assert.deepEqual(readFileSync(data.files[0].image), bytes);
  assert.deepEqual(calls.filter((path) => path.endsWith("/content")), [content(8)]);
  assert.match(JSON.stringify(data.gaps), /missing from current Files/);
  assert.match(JSON.stringify(data.gaps), /task changed/);
  assert.doesNotMatch(JSON.stringify(data), /private-value/);
});

test("log previews redact credentials, keep design locators and expose clipping, HTML and broken media", async (t) => {
  const { wp, routes, read } = await fixture(t);
  wp.description = { raw: "https://www.figma.com/design/f/design?node-id=1-23&signature=private-value" };
  routes.set(base + "/attachments", page([attachment(1), attachment(2), attachment(3, { contentType: "video/mp4" })]));
  routes.set(content(1), (res) => res.setHeader("Content-Type", "text/plain").end("Cookie: private-value\n" + "x".repeat(6100)));
  routes.set(content(2), (res) => res.setHeader("Content-Type", "application/octet-stream").end("<html>private-value"));
  routes.set(content(3), (res) => res.setHeader("Content-Type", "video/mp4").end("invalid"));
  const data = await read();
  assert.match(data.task.description, /node-id=1-23/);
  assert.doesNotMatch(JSON.stringify(data), /private-value/);
  assert.equal(data.files[0].truncated, true);
  assert.match(data.files[1].error, /type/);
  assert.match(data.files[2].error, /corrupt/);
});

test("multi-cookie headers and network captures never expose session values in evidence output", async (t) => {
  const { wp, routes, read, calls } = await fixture(t);
  const header = "Cookie: a=foo; sid=synthetic-session";
  const fields = [{ name: "Cookie", value: "sid=synthetic-session" }];
  wp.description = { raw: "Reproduce\n" + header };
  routes.set(base + "/attachments", page([attachment(1), attachment(2, { fileName: "session.HAR" }), attachment(3), attachment(4)]));
  const samples = ["visible\n" + header, "synthetic-session", JSON.stringify({ log: { entries: [{ request: { headers: fields } }] } }), JSON.stringify(fields, null, 2)];
  samples.forEach((sample, i) => routes.set(content(i + 1), (res) => res.setHeader("Content-Type", "text/plain").end(sample)));
  const data = await read();
  assert.doesNotMatch(JSON.stringify(data), /synthetic-session/);
  assert.match(data.files[0].text, /visible/);
  assert.match(data.task.description, /Reproduce/);
  assert.ok(!calls.includes(content(2)));
  for (const file of data.files.slice(1)) assert.match(file.error, /network capture/);
});

test("the file limit leaves explicit gaps and an id retry can recover the last file", async (t) => {
  const { routes, read, calls } = await fixture(t);
  const items = Array.from({ length: 17 }, (_, i) => attachment(i + 1));
  routes.set(base + "/attachments", page(items));
  for (const item of items) routes.set(content(item.id), (res) => res.setHeader("Content-Type", "text/plain").end("trace"));
  const data = await read();
  assert.match(data.files.at(-1).error, /limit/);
  assert.ok(!calls.includes(content(17)));
  assert.equal((await read("--only", "17")).files.at(-1).text, "trace");
});
