import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, requestJson } from "../lib/api-request.mjs";

function stubFetch(statuses) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push(options.method);
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
    return new Response(status === 200 ? '{"id":"1"}' : '{"message":"busy"}', { status, headers: { "retry-after": "0" } });
  };
  return calls;
}

const noWait = async () => {};

test("a GET is retried after a server error", async () => {
  const calls = stubFetch([503, 200]);
  assert.deepEqual(await requestJson("https://api.example.com/a", { wait: noWait }), { id: "1" });
  assert.equal(calls.length, 2);
});

test("a POST that met a server error is never sent twice, because the server may have saved it", async () => {
  const calls = stubFetch([502, 200]);
  await assert.rejects(requestJson("https://api.example.com/comments", { method: "POST", body: { message: "x" }, wait: noWait }), /HTTP 502/);
  assert.equal(calls.length, 1);
});

test("a rate-limited POST is retried, because the server refused it before saving", async () => {
  const calls = stubFetch([429, 200]);
  assert.deepEqual(await requestJson("https://api.example.com/comments", { method: "POST", body: { message: "x" }, wait: noWait }), { id: "1" });
  assert.deepEqual(calls, ["POST", "POST"]);
});

test("a Google quota 403 is retried and waits longer each time; a permission 403 is not", async () => {
  const waits = [];
  let n = 0;
  globalThis.fetch = async () => (n++ < 2 ? new Response('{"error":{"message":"Quota exceeded for quota metric \'Queries\'"}}', { status: 403 }) : new Response('{"id":"1"}', { status: 200 }));
  assert.deepEqual(await requestJson("https://www.googleapis.com/drive/v3/files/x", { wait: async (s) => waits.push(s) }), { id: "1" });
  assert.deepEqual(waits, [15, 30]);
  globalThis.fetch = async () => new Response('{"error":{"message":"The user does not have sufficient permissions"}}', { status: 403 });
  await assert.rejects(requestJson("https://www.googleapis.com/drive/v3/files/x", { wait: noWait }), /HTTP 403: The user does not have sufficient permissions/);
});

test("redact masks key-value secrets and token-shaped values but keeps the rest of the message", () => {
  const masked = redact("invalid apikey=" + "abcd1234efgh" + ', "token": "' + "s3cr3tvalue" + '", Authorization: Basic ' + "YXBpa2V5OmFiY2RlZmdoaWprbG1ub3A=" + ", sha " + "0123456789abcdef".repeat(2) + ", ghp_" + "abcdefghijklmnopqrstuvwxyz01");
  assert.doesNotMatch(masked, /abcd1234efgh|s3cr3tvalue|YXBpa2V5|0123456789abcdef0123|ghp_abcdef/);
  assert.match(masked, /^invalid apikey=\*\*\*/);
  assert.equal(redact("Subject can't be blank."), "Subject can't be blank.");
});

test("redact masks a URL password and the common vendor key shapes", () => {
  const shapes = {
    "url password": ["git push https://bot:" + "Fak3passw0rdValue" + "@github.com/o/r.git main", "Fak3passw0rdValue"],
    "aws key id": ["key AKIA" + "ABCDEFGHIJKLMNOP" + " used", "AKIAABCDEFGHIJKLMNOP"],
    "aws session id": ["ASIA" + "ABCDEFGHIJKLMNOP", "ASIAABCDEFGHIJKLMNOP"],
    anthropic: ["sk-ant-" + "api03-" + "x".repeat(40), "x".repeat(40)],
    openai: ["export sk-proj-" + "y".repeat(40), "y".repeat(40)],
    slack: ["xoxb-" + "1234567890-" + "z".repeat(24), "z".repeat(24)],
    pem: ["-----BEGIN OPENSSH PRIVATE KEY-----\n" + "b3BlbnNzaC1rZXk".repeat(4) + "\n-----END OPENSSH PRIVATE KEY-----", "b3BlbnNzaC1rZXk"],
    npm: ["npm_" + "A1b2C3d4".repeat(5), "A1b2C3d4"],
    gitlab: ["glpat-" + "q".repeat(20), "q".repeat(20)],
    "0x key": ["cast send --private-key 0x" + "ab12".repeat(16) + " to", "ab12".repeat(16)],
    "hex after an underscore": ["id key_" + "cd34".repeat(8) + " used", "cd34".repeat(8)],
    "bare hex": ["digest " + "ef56".repeat(8), "ef56".repeat(8)],
    "github fine-grained": ["token github" + "_pat_" + "Zq9X".repeat(6) + "_" + "Wy7Zq".repeat(12), "Wy7Zq".repeat(12)],
    "google refresh": ["refresh 1/" + "/" + "0gZqW-x".repeat(9), "0gZqW-x".repeat(9)],
    "google client secret": ["secret GOC" + "SPX-" + "Zq9X".repeat(7), "Zq9X".repeat(7)],
    "google aq api key": ["key AQ" + "." + "AbCd1234_-Xy".repeat(3) + " failed", "AbCd1234_-Xy".repeat(3)],
    "figma oauth": ["bearer fig" + "u_" + "Zq9X".repeat(10), "Zq9X".repeat(10)],
    "telegram bot token in an address": ["GET https://api.telegram.org/bot" + "123456789:AA" + "Zq9X-w_7Kp2".repeat(3) + "/getMe", "Zq9X-w_7Kp2"],
    "figma oauth refresh": ["refresh fig" + "ur_" + "Zq9X".repeat(10), "Zq9X".repeat(10)],
  };
  for (const [name, [text, secret]] of Object.entries(shapes)) assert.ok(!redact(text).includes(secret), name);
  assert.equal(redact("cookie=absent method=POST path=/orders status=500"), "cookie=*** method=POST path=/orders status=500");
  assert.equal(redact("cursor 1700000000123:AA" + "Zq9X-w_7Kp2".repeat(3)), "cursor 1700000000123:AA" + "Zq9X-w_7Kp2".repeat(3));
  assert.equal(redact("check AQ.status ok"), "check AQ.status ok");
  assert.equal(redact("const limit = AQ.MAX_CONCURRENT_REQUESTS; AQ.getActiveQuestionCount()"), "const limit = AQ.MAX_CONCURRENT_REQUESTS; AQ.getActiveQuestionCount()");
  assert.equal(redact("git push https://github.com/o/r.git main"), "git push https://github.com/o/r.git main");
  assert.equal(redact("ask the task-list owner; risk-sk-items stay"), "ask the task-list owner; risk-sk-items stay");
  const address = "0x" + "ab12".repeat(10);
  assert.equal(redact(`send to ${address} now`), `send to ${address} now`);
  assert.equal(redact("run 123e4567-e89b-12d3-a456-426614174000 ok"), "run 123e4567-e89b-12d3-a456-426614174000 ok");
});

test("a failed request carries its HTTP status, whether it was a quota 403, and Retry-After", async () => {
  globalThis.fetch = async () => new Response('{"error":{"message":"The caller does not have permission"}}', { status: 403 });
  await assert.rejects(requestJson("https://docs.example/v1/documents/D"), (error) => error.status === 403 && error.quota === false);
  globalThis.fetch = async () => new Response('{"error":{"message":"Quota exceeded for quota metric"}}', { status: 403 });
  await assert.rejects(requestJson("https://docs.example/v1/documents/D", { retries: 0 }), (error) => error.status === 403 && error.quota === true);
  const calls = stubFetch([429]);
  await assert.rejects(requestJson("https://api.figma.example/v1/files/F/nodes", { retry429: false, wait: noWait }), (error) => error.status === 429 && error.retryAfter === null);
  assert.equal(calls.length, 1);
});

test("a Retry-After longer than a minute is not waited out: the request fails at once and names the wait", async () => {
  const waits = [];
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response('{"message":"slow down"}', { status: 429, headers: { "retry-after": "86400" } });
  };
  await assert.rejects(requestJson("https://api.example.com/comments", { method: "POST", body: { message: "x" }, wait: async (s) => waits.push(s) }), (error) => error.status === 429 && error.retryAfter === 86400 && /asks to wait 86400 s, longer than 60 s; nothing more was sent/.test(error.message));
  assert.deepEqual(waits, []);
  assert.equal(calls, 1);
  globalThis.fetch = async () => (calls++ === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "60" } }) : new Response('{"id":"1"}', { status: 200 }));
  assert.deepEqual(await requestJson("https://api.example.com/a", { wait: async (s) => waits.push(s) }), { id: "1" });
  assert.deepEqual(waits, [60]);
});

test("a request that takes longer than its timeout fails with a clear message", async () => {
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
  await assert.rejects(requestJson("https://slow.example/a", { timeout: 50 }), /GET \/a timed out after 0\.05 s/);
});

test("a response whose body stalls past the timeout fails with the same clear message", async () => {
  globalThis.fetch = async (url, options) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
          options.signal.addEventListener("abort", () => controller.error(options.signal.reason));
        },
      }),
    );
  await assert.rejects(requestJson("https://slow.example/b", { timeout: 50 }), /^Error: GET \/b timed out after 0\.05 s$/);
});

test("an error body that echoes a secret is redacted before it reaches the thrown message", async () => {
  globalThis.fetch = async () => new Response("bad request for apikey=topsecretvalue123", { status: 400 });
  await assert.rejects(requestJson("https://op.example/api/v3/x"), (error) => !error.message.includes("topsecretvalue123") && /apikey=\*\*\*/.test(error.message));
});
