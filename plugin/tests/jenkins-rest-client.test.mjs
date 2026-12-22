import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { csvRows, jenkinsClient, readCredentials } from "../deployers/jenkins-rest-client.mjs";
import { FAKE_TOKEN, FAKE_USER, fakeCredentials, startFakeJenkins } from "./fake-jenkins-server-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const LIVE = "fedcba9876543210fedcba9876543210fedcba98";

function credentialsFile(text) {
  const file = join(tempDir("tedy-jenkins-csv-"), "ci-user.csv");
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

const goodFile = () => credentialsFile(`User Name,API Token,Created\n${FAKE_USER},${FAKE_TOKEN},2026-01-01\n`);

test("the credentials CSV is read by its header row, in the shapes a hand-kept file takes", () => {
  assert.deepEqual(csvRows('﻿a,"b ""q"", c"\r\n\r\n1,2\n'), [["a", 'b "q", c'], ["1", "2"]]);
  for (const text of [`user,token\n${FAKE_USER},${FAKE_TOKEN}\n`, `"Username","Api_Token"\r\n"${FAKE_USER}","${FAKE_TOKEN}"`, `Created,Login,Password\n2026,${FAKE_USER},${FAKE_TOKEN}\n\n`]) assert.deepEqual(readCredentials(credentialsFile(text)), { user: FAKE_USER, token: FAKE_TOKEN }, text);
});

test("a credentials CSV with no usable header, several rows or an empty cell fails without printing a cell", () => {
  const cases = [
    [`${FAKE_USER},${FAKE_TOKEN}\n`, /names no user column/],
    [`user,secret\n${FAKE_USER},${FAKE_TOKEN}\n`, /names no token column/],
    [`user,token\n${FAKE_USER},${FAKE_TOKEN}\nother,${FAKE_TOKEN}2\n`, /holds 2 data rows/],
    [`user,token\n${FAKE_USER},\n`, /empty token cell/],
  ];
  for (const [text, expected] of cases) {
    const read = readCredentials(credentialsFile(text));
    assert.match(read.failure, expected, text);
    assert.doesNotMatch(read.failure, new RegExp(`${FAKE_USER}|${FAKE_TOKEN}`), text);
  }
  assert.match(readCredentials("/nonexistent/ci.csv").failure, /could not be read \(ENOENT\)/);
});

test("lastBuild reads the job's builds with the user and token, and picks the newest success with the asked parameters", async () => {
  const jenkins = await startFakeJenkins({
    builds: {
      "shop/promote": [
        { number: 12, result: "FAILURE", parameters: { ENV: "dev", SHA: "1".repeat(40) } },
        { number: 11, result: "SUCCESS", parameters: { ENV: "prod", SHA: "2".repeat(40) } },
        { number: 10, result: "SUCCESS", parameters: { ENV: "dev", SHA: LIVE, APP: "api" } },
      ],
    },
  });
  try {
    const client = jenkinsClient({ url: `${jenkins.url}/`, credentialsFile: goodFile() });
    assert.deepEqual(await client.lastBuild("shop/promote", { ENV: "dev", APP: "api" }), { number: 10, result: "SUCCESS", building: false, parameters: { ENV: "dev", SHA: LIVE, APP: "api" }, revisions: [] });
    assert.equal(await client.lastBuild("shop/promote", { ENV: "staging" }), null);
    const read = jenkins.requests.find((request) => request.path === "/job/shop/job/promote/api/json");
    assert.match(read.query.tree, /^builds\[number,result,building,actions\[parameters\[name,value\],lastBuiltRevision\[SHA1\],remoteUrls\]\]\{0,50\}$/);
    await assert.rejects(client.lastBuild("shop/missing", {}), /GET \/job\/shop\/job\/missing\/api\/json on .* answered 404/);
    await assert.rejects(jenkinsClient({ url: jenkins.url, credentialsFile: credentialsFile(`user,token\n${FAKE_USER},wrong-token\n`) }).lastBuild("shop/promote", {}), (error) => /answered 401/.test(error.message) && !error.message.includes("wrong-token"));
  } finally {
    await jenkins.close();
  }
});

test("build posts the parameters in the body with the crumb and its session cookie, then reads the build number from the queue item", async () => {
  const jenkins = await startFakeJenkins({ builds: { "shop/promote": [] }, queueWaits: 2 });
  try {
    const client = jenkinsClient({ url: jenkins.url, credentialsFile: goodFile(), pollMs: 5 });
    assert.deepEqual(await client.build("shop/promote", { ENV: "dev", SHA }), { queue: "/queue/item/7", number: 42 });
    const posted = jenkins.requests.find((request) => request.method === "POST");
    assert.equal(posted.path, "/job/shop/job/promote/buildWithParameters");
    assert.deepEqual(posted.query, {});
    assert.deepEqual(Object.fromEntries(new URLSearchParams(posted.body)), { ENV: "dev", SHA });
    assert.equal(posted.headers["content-type"], "application/x-www-form-urlencoded");
    assert.equal(jenkins.requests.filter((request) => request.path === "/queue/item/7/api/json").length, 3);
  } finally {
    await jenkins.close();
  }
});

test("build works with no crumb issuer, stops on a cancelled or still-queued item, and never follows a queue item to another origin", async () => {
  const plain = await startFakeJenkins({ builds: { promote: [] }, crumb: false, queueWaits: 99 });
  try {
    const client = jenkinsClient({ url: plain.url, credentialsFile: goodFile(), pollMs: 5, waitMs: 30 });
    const started = await client.build("promote", { ENV: "dev" });
    assert.equal(started.number, undefined);
    assert.match(started.waiting, /Waiting for next available executor/);
    assert.equal(plain.requests.find((request) => request.method === "POST").headers["jenkins-crumb"], undefined);
  } finally {
    await plain.close();
  }
  const elsewhere = await startFakeJenkins({ builds: { promote: [] }, queueLocation: "http://other.example.com/queue/item/7/" });
  try {
    const client = jenkinsClient({ url: elsewhere.url, credentialsFile: goodFile(), pollMs: 5 });
    assert.deepEqual(await client.build("promote", {}), { queue: "/queue/item/7", number: 42 });
  } finally {
    await elsewhere.close();
  }
  const outside = await startFakeJenkins({ builds: { promote: [] }, queueLocation: "http://other.example.com/elsewhere/7/" });
  try {
    await assert.rejects(jenkinsClient({ url: outside.url, credentialsFile: goodFile() }).build("promote", {}), /is not under .*\/queue\/item\//);
  } finally {
    await outside.close();
  }
});

test("updateSecretFile posts config.xml to the credential endpoint, keeping its scope, description and file name, with the content as padded base64", async () => {
  const content = "DB_PASSWORD=fake-s3cr3t-value\nTOKEN=fake-token-789&<x>";
  const jenkins = await startFakeJenkins({ credentials: [fakeCredentials()] });
  try {
    const client = jenkinsClient({ url: jenkins.url, credentialsFile: goodFile() });
    assert.deepEqual(await client.updateSecretFile("shop-api-env-dev", content), { id: "shop-api-env-dev", fileName: ".env" });
    const stored = jenkins.store.get("shop-api-env-dev");
    assert.equal(stored.bytes, content);
    const secretBytes = stored.posted.match(/<secretBytes>([^<]*)<\/secretBytes>/)[1];
    assert.equal(secretBytes, Buffer.from(content).toString("base64"));
    assert.equal(secretBytes.length % 4, 0);
    assert.match(stored.posted, /^<org\.jenkinsci\.plugins\.plaincredentials\.impl\.FileCredentialsImpl>\n  <scope>GLOBAL<\/scope>\n  <id>shop-api-env-dev<\/id>\n  <description>API env &amp; keys &lt;dev&gt;<\/description>\n  <fileName>\.env<\/fileName>\n/);
    const post = jenkins.requests.find((request) => request.method === "POST");
    assert.equal(post.path, "/credentials/store/system/domain/_/credential/shop-api-env-dev/config.xml");
    assert.equal(post.headers["content-type"], "application/xml");
    assert.ok(!jenkins.requests.some((request) => /script/i.test(request.path) || /updateSubmit/.test(request.path)));
  } finally {
    await jenkins.close();
  }
});

test("updateSecretFile with the deploy job writes to the one store holding the credential, nearest folder first, and refuses none or several", async () => {
  const content = "DB_PASSWORD=fake-s3cr3t-value";
  const id = "acme-api-env-dev";
  const stores = (folders) => folders.map((folder) => fakeCredentials({ id, folder }));
  const tried = ["/job/Acme/job/api/credentials/store/folder", "/job/Acme/credentials/store/folder", "/credentials/store/system"].map((store) => `${store}/domain/_/credential/${id}/config.xml`);
  for (const [name, held, written] of [["item folder", stores(["Acme/api"]), tried[0]], ["parent folder", stores(["Acme"]), tried[1]], ["system", stores([null]), tried[2]]]) {
    const jenkins = await startFakeJenkins({ credentials: held });
    try {
      const client = jenkinsClient({ url: jenkins.url, credentialsFile: goodFile() });
      assert.deepEqual(await client.updateSecretFile(id, content, { jobs: ["/Acme/api/"] }), { id, fileName: ".env" }, name);
      assert.deepEqual(jenkins.requests.filter((request) => request.method === "POST").map((request) => request.path), [written], name);
      assert.equal([...jenkins.store.values()][0].bytes, content, name);
      assert.deepEqual(jenkins.requests.filter((request) => request.method === "GET" && request.path.includes("/credential/")).map((request) => request.path), [...tried, written], name);
    } finally {
      await jenkins.close();
    }
  }
  for (const [name, held, message] of [["none", [], new RegExp(`credential ${id} is in none of the stores tried \\(${tried.join(", ")}\\); nothing was written`)], ["two", stores(["Acme/api", null]), new RegExp(`credential ${id} is in 2 stores \\(${tried[0]}, ${tried[2]}\\), so the one Jenkins resolves is unknown; nothing was written`)]]) {
    const jenkins = await startFakeJenkins({ credentials: held });
    try {
      const client = jenkinsClient({ url: jenkins.url, credentialsFile: goodFile() });
      await assert.rejects(client.updateSecretFile(id, content, { jobs: ["Acme/api"] }), (error) => message.test(error.message) && !error.message.includes("secretBytes") && !error.message.includes("redacted"), name);
      assert.ok(!jenkins.requests.some((request) => request.method === "POST"), name);
    } finally {
      await jenkins.close();
    }
  }
});

test("updateSecretFile refuses a credential that is not a secret file and a missing one, and writes nothing", async () => {
  const jenkins = await startFakeJenkins({ credentials: [fakeCredentials({ id: "shop-token", kind: "org.jenkinsci.plugins.plaincredentials.impl.StringCredentialsImpl" })] });
  try {
    const client = jenkinsClient({ url: jenkins.url, credentialsFile: goodFile() });
    await assert.rejects(client.updateSecretFile("shop-token", "x"), /is org\.jenkinsci\.plugins\.plaincredentials\.impl\.StringCredentialsImpl, not a secret file credential/);
    await assert.rejects(client.updateSecretFile("absent", "x"), /credential\/absent\/config\.xml on .* answered 404/);
    assert.ok(!jenkins.requests.some((request) => request.method === "POST"));
  } finally {
    await jenkins.close();
  }
});
