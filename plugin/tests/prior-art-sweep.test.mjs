import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkAdrText } from "../lib/prior-art.mjs";
import { domainTtlDays, parseCard, parseNote, volatileStaleEntries } from "../lib/prior-art-index.mjs";
import {
  assignCandidateIds,
  buildArxivQuery,
  buildLast30DaysPlan,
  executeSweep,
  formatSweepReceipt,
  isPrivateOrReservedIp,
  loadRadarSources,
  main as sweepMain,
  parseAgentReachEnvelope,
  parseArgs,
  safeFetchText,
  validatePublicUrl,
} from "../lib/prior-art-sweep.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

test("isPrivateOrReservedIp blocks loopback, RFC1918, CGNAT/Tailscale, link-local, and un-normalized/mapped/NAT64 IPv6 ranges", () => {
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);
  assert.equal(isPrivateOrReservedIp("1.1.1.1"), false);
  assert.equal(isPrivateOrReservedIp("2606:4700:4700::1111"), false);
  assert.equal(isPrivateOrReservedIp("2001:4860:4860::8888"), false);

  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("10.0.0.5"), true);
  assert.equal(isPrivateOrReservedIp("172.20.0.1"), true);
  assert.equal(isPrivateOrReservedIp("192.168.1.10"), true);
  assert.equal(isPrivateOrReservedIp("100.64.0.1"), true);
  assert.equal(isPrivateOrReservedIp("100.100.100.100"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("::1"), true);
  assert.equal(isPrivateOrReservedIp("0:0:0:0:0:0:0:1"), true);
  assert.equal(isPrivateOrReservedIp("0:0:0:0:0:0:0:0"), true);
  assert.equal(isPrivateOrReservedIp("fe80::1"), true);
  assert.equal(isPrivateOrReservedIp("feb0::1"), true);
  assert.equal(isPrivateOrReservedIp("fd12:3456::1"), true);
  assert.equal(isPrivateOrReservedIp("ff02::1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("0:0:0:0:0:ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("0:0:0:0:0:ffff:169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("64:ff9b::169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("2001:db8::1"), true);
  assert.equal(isPrivateOrReservedIp("2002:7f00:1::1"), true);
  assert.equal(isPrivateOrReservedIp("not-an-ip"), true);
});

test("validatePublicUrl and safeFetchText reject trailing-dot localhost, NAT64 literals, private DNS, and SSRF redirect hops", async () => {
  await assert.rejects(() => validatePublicUrl("file:///etc/passwd"), /unsupported URL scheme/);
  await assert.rejects(() => validatePublicUrl("http://localhost:8080/api"), /blocked non-public host/);
  await assert.rejects(() => validatePublicUrl("http://localhost./api"), /blocked non-public host/);
  await assert.rejects(() => validatePublicUrl("http://sub.localhost/api"), /blocked non-public host/);
  await assert.rejects(() => validatePublicUrl("http://x.local./api"), /blocked non-public host/);
  await assert.rejects(() => validatePublicUrl("http://[64:ff9b::169.254.169.254]/"), /blocked private IP literal/);
  await assert.rejects(
    () => validatePublicUrl("https://internal.example.com/feed", async () => [{ address: "100.64.0.9" }]),
    /blocked DNS resolution/,
  );

  const resolveHost = async (host) => (host === "public.example.com" ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "169.254.169.254", family: 4 }]);
  const fetchRedirectToMetadata = async (url) => {
    if (url.startsWith("https://public.example.com")) {
      return {
        status: 302,
        ok: false,
        headers: new Map([["location", "http://169.254.169.254/latest/meta-data/"]]),
      };
    }
    return { status: 200, ok: true, text: async () => "leaked" };
  };
  await assert.rejects(
    () => safeFetchText("https://public.example.com/rss", { fetchImpl: fetchRedirectToMetadata, resolveHost }),
    /blocked private IP literal/,
  );

  const okText = await safeFetchText("https://public.example.com/rss", {
    fetchImpl: async () => ({ status: 200, ok: true, text: async () => "<rss>ok</rss>" }),
    resolveHost,
  });
  assert.equal(okText, "<rss>ok</rss>");
});

test("buildArxivQuery, buildLast30DaysPlan, parseAgentReachEnvelope, assignCandidateIds, and radar-sources work deterministically", () => {
  assert.equal(buildArxivQuery("agent harness for the living spec"), "all:agent+AND+all:harness+AND+all:living+AND+all:spec");
  const plan = buildLast30DaysPlan("meta harness");
  assert.equal(plan.intent, "deep_dive");
  assert.equal(plan.subqueries[0].search_query, "meta harness");
  assert.deepEqual(plan.omit_sources, []);

  const needLogin = parseAgentReachEnvelope(JSON.stringify({ ok: false, error: { code: "NEED_LOGIN" } }), false);
  assert.deepEqual(needLogin, { status: "need_login", hits: 0, items: [] });

  const parseErr = parseAgentReachEnvelope("not json at all", true);
  assert.deepEqual(parseErr, { status: "parse_error", hits: 0, items: [] });

  const okEnvelope = parseAgentReachEnvelope(JSON.stringify({ ok: true, items: [{ title: "Post A", url: "https://example.com/a" }] }), true);
  assert.equal(okEnvelope.status, "ok");
  assert.equal(okEnvelope.hits, 1);

  const table = assignCandidateIds([
    { channel: "github", title: "Repo One", url: "https://github.com/o/r1" },
    { channel: "web", title: "Duplicate", url: "https://github.com/o/r1" },
    { channel: "hn", title: "Story Two", url: "https://news.ycombinator.com/item?id=1" },
  ]);
  assert.deepEqual(table.map((row) => row.id), ["S1", "S2"]);

  const receipt = formatSweepReceipt([
    { channel: "github", status: "ok", hits: 4, raw: "a" },
    { channel: "x", status: "need_login", hits: 99, raw: "b" },
    { channel: "hn", status: "ok", hits: 3, raw: "c" },
  ]);
  assert.match(receipt, /^sweep-receipt: sha256:[0-9a-f]{64} \(github, x:need_login, hn, 7 hits\)$/);

  const radar = loadRadarSources();
  const totalFeeds = Object.values(radar.domains).reduce((sum, d) => sum + d.feeds.length, 0);
  assert.equal(totalFeeds, 32);
  assert.ok(radar.domains["security-web3-fintech"].repos.includes("tigerbeetle/tigerbeetle"));
});

test("executeSweep, parseArgs, and main sanitize leading dashes, fetch all domain feeds, and report feeds:error when all feeds fail", async () => {
  assert.equal(parseArgs(["--topic", "---"]), null);
  assert.equal(parseArgs(["--topic", "--no-http"]), null);
  assert.deepEqual(parseArgs(["--topic", " -ledger invariant", "--no-http"]), {
    topic: "ledger invariant",
    outDir: undefined,
    domain: undefined,
    includeHttp: false,
  });

  const seenCalls = [];
  const fakeProbe = (bin, args) => {
    seenCalls.push([bin, args]);
    if (bin === "gh" && args[1] === "repos") {
      return { ok: true, stdout: JSON.stringify([{ fullName: "o/r", url: "https://github.com/o/r", description: "desc" }]), stderr: "" };
    }
    if (bin === "gh" && args[1] === "code") {
      return { ok: true, stdout: "[]", stderr: "" };
    }
    if (bin === "agent-reach" && args[0] === "twitter") {
      return { ok: false, stdout: JSON.stringify({ ok: false, error: { code: "NEED_LOGIN" } }), stderr: "" };
    }
    return { ok: true, stdout: JSON.stringify({ ok: true, items: [{ title: "Item", url: `https://example.com/${args[0]}` }] }), stderr: "" };
  };

  const outDir = tempDir("tedy-sweep-out-");
  const failingSweep = await executeSweep("--ledger invariant", {
    outDir,
    domain: "agent-harnesses",
    last30BinPath: join(outDir, "absent-last30days"),
    probeRunner: fakeProbe,
    fetcher: async () => {
      throw new Error("network down");
    },
  });

  assert.equal(seenCalls[0][1].at(-2), "--");
  assert.equal(seenCalls[0][1].at(-1), "ledger invariant");
  assert.equal(failingSweep.results.find((r) => r.channel === "feeds").status, "error");
  assert.match(failingSweep.receipt, /feeds:error/);
  assert.ok(JSON.parse(readFileSync(join(outDir, "candidates.json"), "utf8")).length >= 2);

  const fetchedUrls = [];
  const okSweep = await executeSweep("agent harness", {
    domain: "agent-harnesses",
    last30BinPath: join(outDir, "absent-last30days"),
    probeRunner: fakeProbe,
    fetcher: async (url) => {
      fetchedUrls.push(url);
      if (url.includes("algolia")) return JSON.stringify({ hits: [{ title: "HN", url: "https://example.com/hn", points: 10, num_comments: 2 }] });
      if (url.includes("arxiv")) return "<feed><entry><id>https://arxiv.org/abs/2603.28052</id><title>Meta</title></entry></feed>";
      if (url.includes("openalex")) return JSON.stringify({ results: [{ display_name: "OA", id: "https://openalex.org/W1", cited_by_count: 3, publication_year: 2026 }] });
      return "agent harness feed line\n";
    },
  });
  const radar = loadRadarSources();
  for (const feedUrl of radar.domains["agent-harnesses"].feeds) {
    assert.ok(fetchedUrls.includes(feedUrl), `expected feed ${feedUrl} to be fetched`);
  }
  assert.equal(okSweep.results.find((r) => r.channel === "feeds").status, "ok");

  let buf = "";
  const code = await sweepMain(["--list-domains"], { stdout: { write: (s) => (buf += s) }, stderr: { write: () => {} } });
  assert.equal(code, 0);
  assert.match(buf, /agent-harnesses:/);
});

test("prior-art checkAdrText enforces at least two healthy channels in sweep-receipt", () => {
  const sampleHex = "0123456789abcdef".repeat(2);
  const brokenAdr = [
    "# 0070: Sample",
    "",
    "## Prior art",
    "",
    'no prior art: 2026-12-05 github: "agent harness"; reddit: "agent harness"',
    `sweep-receipt: sha256:${sampleHex} (github, x:need_login, reddit:timeout, 1 hits)`,
    "",
    "position: none (sample)",
  ].join("\n");
  const errs = checkAdrText(brokenAdr, { cardExists: () => true, positionRequired: true, sweepRequired: true });
  assert.ok(errs.some((e) => e.includes("only 1 healthy channel")));

  const healthyAdr = brokenAdr.replace("(github, x:need_login, reddit:timeout, 1 hits)", "(github, x:need_login, web, hn, 5 hits)");
  assert.deepEqual(checkAdrText(healthyAdr, { cardExists: () => true, positionRequired: true, sweepRequired: true }), []);
});

test("domainTtlDays and volatileStaleEntries apply 45d, 90d, and 180d volatility tiers across cards and notes", () => {
  assert.equal(domainTtlDays(["ai-models", "governance"]), 45);
  assert.equal(domainTtlDays(["agent-skills", "security"]), 90);
  assert.equal(domainTtlDays(["security", "backend"]), 180);

  const repo = tempDir("tedy-ttl-repo-");
  mkdirSync(join(repo, "docs/prior-art"), { recursive: true });
  const cardText = [
    "---",
    "name: o/model-card",
    "pinned: https://github.com/o/model-card/tree/" + "a".repeat(40),
    "license: MIT",
    "studied: 2026-10-01",
    "channel: github",
    "domains: ai-models",
    "use-when: choosing a model",
    "---",
    "",
    "# o/model-card",
    "",
    "## Lessons",
    "- Check model drift: touches README.md:1; gap; low.",
    "",
  ].join("\n");
  writeFileSync(join(repo, "docs/prior-art/model-card.md"), cardText);

  const cardEntry = parseCard({ slug: "model-card", text: cardText });
  const freshSecurityNote = parseNote({
    slug: "sec-note",
    place: "private",
    text: [
      "---",
      "title: Security invariant",
      "domains: security",
      "use-when: checking ledger bounds",
      "channels: blog",
      "verified: yes",
      "read: 2026-08-01",
      "tier: technically-verified",
      "---",
      "",
      "Body.",
      "",
      "## Sources",
      "- https://example.com/sec",
      "",
    ].join("\n"),
  });

  const stale = volatileStaleEntries(repo, [cardEntry, freshSecurityNote], "2026-12-05");
  assert.deepEqual(stale.map((item) => item.slug), ["model-card"]);
  assert.equal(stale[0].ttlDays, 45);
});

test("security-web3-fintech domain queries Lobste.rs cryptography tag instead of broken crypto 404", async () => {
  const outDir = tempDir("tedy-sweep-sec-");
  const seenUrls = [];
  await executeSweep("double entry ledger", {
    domain: "security-web3-fintech",
    outDir,
    last30BinPath: join(outDir, "absent-last30days"),
    probeRunner: () => ({ ok: false, status: 1, stdout: "", stderr: "disabled" }),
    fetcher: async (url) => {
      seenUrls.push(url);
      if (url.includes("lobste.rs")) return JSON.stringify([{ short_id: "s1", title: "Ledger audit", url: "https://example.org/ledger" }]);
      if (url.includes("algolia")) return JSON.stringify({ hits: [] });
      if (url.includes("arxiv")) return "<feed></feed>";
      if (url.includes("openalex")) return JSON.stringify({ results: [] });
      return "";
    },
  });
  assert.ok(seenUrls.includes("https://lobste.rs/t/cryptography.json"), `expected cryptography.json in ${seenUrls.join(", ")}`);
  assert.ok(!seenUrls.includes("https://lobste.rs/t/crypto.json"), "broken /t/crypto.json must not be fetched");
});
