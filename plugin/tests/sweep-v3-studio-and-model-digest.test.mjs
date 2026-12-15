import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGY_SETTINGS_REASON, SETTINGS_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { spendByModel, transcriptEntries } from "../lib/kit-digest.mjs";
import { cleanVttTranscript, executeSweep, extractYoutubeSubtitle, main as sweepMain, parseArgs as sweepParseArgs, parseFeedItems } from "../lib/prior-art-sweep.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { parseMarkdownBlocks, renderCockpitHtml, renderDecisionCanvasHtml, runStudioCli } from "../lib/studio.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY_BIN = join(REPO, "bin/tedy.mjs");

test("subtitle ignores incomplete timings, empty cues and note blocks", () => {
  for (const body of [
    "00:00.000 -->\nDescription only",
    "00:00.000 --> 00:01.000\n\nNOTE metadata\nDescription only",
    "NOTE metadata\n00:00.000 --> 00:01.000\nDescription only",
    "00:01.000 --> 00:00.000\nReversed",
  ]) {
    const result = extractYoutubeSubtitle("https://youtu.be/abc", {
      probeRunner(bin, args) {
        if (bin !== "yt-dlp") return { ok: false, stdout: "" };
        writeFileSync(args[args.indexOf("-o") + 1].replace("%(ext)s", "en.vtt"), "WEBVTT\n\n" + body);
        return { ok: true };
      },
    });
    assert.equal(result.ok, false, body);
  }
  assert.equal(cleanVttTranscript("WEBVTT\r\n\r\ncue-A\r\n00:01.000 --> 00:02.000 align:start\r\n42\r\n\r\nNOTE hidden\r\nmetadata"), "42");
});

test("subtitle accepts caption text only and stops when the provider rate limits", () => {
  const url = "https://youtu.be/abc";
  const probe = (response, first = { ok: false, stderr: "" }) => {
    const calls = [];
    const result = extractYoutubeSubtitle(url, {
      probeRunner(bin, args) {
        calls.push([bin, ...args]);
        return bin === "yt-dlp" ? first : { ok: true, stdout: JSON.stringify(response) };
      },
    });
    return { result, calls };
  };
  const captions = { ok: true, channel: "youtube", action: "subtitle", items: [{ text: "  Speech  " }] };
  for (const bad of [{ ...captions, action: "read" }, { ...captions, items: [] }, { ...captions, items: [{ text: " " }] }, "description", null]) {
    assert.equal(probe(bad).result.ok, false);
  }
  const { result, calls } = probe(captions);
  assert.equal(result.text, "Speech");
  assert.deepEqual(calls[1].slice(0, 4), ["agent-reach", "youtube", "subtitle", url]);
  assert.match(probe({ ok: false, error: { code: "RATE_LIMITED" } }).result.error, /rate_limited/i);
  const limited = probe(captions, { ok: false, stderr: "HTTP Error 429: Too Many Requests" });
  assert.equal(limited.calls.length, 1);
  assert.equal(limited.result.ok, false);
  const vtt = extractYoutubeSubtitle(url, {
    probeRunner(bin, args) {
      assert.equal(bin, "yt-dlp");
      const template = args[args.indexOf("-o") + 1];
      writeFileSync(template.replace("%(ext)s", "en.vtt"), "WEBVTT\nDescription only");
      writeFileSync(template.replace("%(ext)s", "vi.vtt"), "WEBVTT\nTitle\n\n00:00.000 --> 00:01.000\nXin chào");
      return { ok: true };
    },
  });
  assert.equal(vtt.text, "Xin chào");
});

test("prior-art-sweep v3 executes all 6 radar-sources fields, Lobste.rs, automatic Exa fallbacks, VTT subtitle cleaning, and stdout Top-10", async () => {
  const rssAndAtom = `
    <feed>
      <entry>
        <title><![CDATA[Coding Agent Harness Design]]></title>
        <link href="https://simonwillison.net/2026/Nov/10/agent-harness/" rel="alternate"/>
        <summary>Deep dive into deterministic PreToolUse hooks and context caching.</summary>
      </entry>
    </feed>
    <rss><channel>
      <item>
        <title>Why Daemons Break Agents</title>
        <link>https://mitchellh.com/writing/agent-daemons</link>
        <description>Stateless CLI tools outperform background workers on harness stability.</description>
      </item>
    </channel></rss>
  `;
  const feedHits = parseFeedItems(rssAndAtom, ["harness", "stateless"]);
  assert.equal(feedHits.length, 2);
  assert.equal(feedHits[0].url, "https://simonwillison.net/2026/Nov/10/agent-harness/");
  assert.equal(feedHits[1].url, "https://mitchellh.com/writing/agent-daemons");

  const mdFeed = "- [Using HTML for Agent Reviews](https://claude.dev/blog/html-reviews): Fast visual harness verification\n";
  const mdHits = parseFeedItems(mdFeed, ["harness"]);
  assert.equal(mdHits.length, 1);
  assert.equal(mdHits[0].url, "https://claude.dev/blog/html-reviews");

  const vtt = [
    "WEBVTT",
    "Kind: captions",
    "",
    "00:00:01.000 --> 00:00:04.000",
    "<c>Deterministic</c> gates beat prose instructions.",
    "",
    "00:00:04.000 --> 00:00:07.000",
    "Deterministic gates beat prose instructions.",
    "Always verify on a clean commit.",
  ].join("\n");
  assert.equal(cleanVttTranscript(vtt), "Deterministic gates beat prose instructions. Always verify on a clean commit.");

  const probeCalls = [];
  const fakeProbe = (bin, args) => {
    probeCalls.push([bin, ...args]);
    if (bin === "gh" && args[0] === "search" && args[1] === "repos") {
      return { ok: true, stdout: JSON.stringify([{ fullName: "acme/harness", url: "https://github.com/acme/harness", description: "agent harness" }]), stderr: "" };
    }
    if (bin === "gh" && args[0] === "search" && args[1] === "code") {
      return { ok: true, stdout: "[]", stderr: "" };
    }
    if (bin === "gh" && args[0] === "search" && args[1] === "issues") {
      return {
        ok: true,
        stdout: JSON.stringify([{ title: "Hook timeout postmortem", url: "https://github.com/anthropics/claude-code/issues/999", commentsCount: 42 }]),
        stderr: "",
      };
    }
    if (bin === "agent-reach" && args[0] === "twitter") {
      return { ok: false, stdout: JSON.stringify({ ok: false, error: { code: "NEED_LOGIN" } }), stderr: "" };
    }
    if (bin === "agent-reach" && args[0] === "reddit") {
      return { ok: false, stdout: JSON.stringify({ ok: false, error: { code: "TIMEOUT" } }), stderr: "" };
    }
    if (bin === "agent-reach" && args[0] === "web") {
      const q = args[2] ?? "";
      if (q.includes("site:x.com")) {
        return { ok: true, stdout: JSON.stringify({ ok: true, items: [{ title: "@ClaudeDevs thread", url: "https://x.com/ClaudeDevs/status/123", snippet: "hooks update" }] }), stderr: "" };
      }
      if (q.includes("site:reddit.com")) {
        return { ok: true, stdout: JSON.stringify({ ok: true, items: [{ title: "r/ClaudeCode harness post", url: "https://www.reddit.com/r/ClaudeCode/comments/abc/post/", snippet: "real lessons" }] }), stderr: "" };
      }
      return { ok: true, stdout: JSON.stringify({ ok: true, items: [{ title: "Web article", url: "https://example.com/harness", snippet: "overview" }] }), stderr: "" };
    }
    if (bin === "agent-reach" && args[0] === "youtube") {
      return { ok: true, stdout: JSON.stringify({ ok: true, items: [] }), stderr: "" };
    }
    return { ok: false, stdout: "", stderr: "not mocked" };
  };

  const fetchedUrls = [];
  const fakeFetcher = async (url) => {
    fetchedUrls.push(url);
    if (url.includes("hn.algolia.com")) return JSON.stringify({ hits: [{ title: "HN Harness Story", url: "https://example.org/hn-story", points: 120, num_comments: 45 }] });
    if (url.includes("export.arxiv.org")) return "<feed><entry><id>http://arxiv.org/abs/2612.00001</id><title>Agent Harness Paper</title></entry></feed>";
    if (url.includes("api.openalex.org")) return JSON.stringify({ results: [] });
    if (url.includes("lobste.rs")) return JSON.stringify([{ short_id: "abc123", title: "Agent Harness Engineering on Lobsters", url: "https://example.org/lobsters-harness", score: 33, comment_count: 12 }]);
    return rssAndAtom;
  };

  const sweepRes = await executeSweep("agent harness", {
    domain: "agent-harnesses",
    probeRunner: fakeProbe,
    fetcher: fakeFetcher,
    last30BinPath: "/nonexistent/last30days",
  });

  assert.ok(probeCalls.some((c) => c[0] === "gh" && c[1] === "search" && c[2] === "issues"), "must query closed issues on domain seed repos");
  assert.ok(probeCalls.some((c) => c[0] === "agent-reach" && c[1] === "web" && String(c[3]).includes("site:x.com") && String(c[3]).includes("ClaudeDevs")), "must fallback to Exa site:x.com with domain voices");
  assert.ok(probeCalls.some((c) => c[0] === "agent-reach" && c[1] === "web" && String(c[3]).includes("site:reddit.com") && String(c[3]).includes("ClaudeCode")), "must fallback to Exa site:reddit.com with domain subreddits");
  assert.ok(fetchedUrls.some((u) => u.includes("export.arxiv.org") && u.includes("cat%3Acs.SE")), "must filter arXiv by domain categories");
  assert.ok(fetchedUrls.filter((u) => u.includes("hn.algolia.com")).length >= 2, "must execute domain hnQueries in addition to primary topic");
  assert.ok(fetchedUrls.some((u) => u.includes("lobste.rs")), "must query Lobste.rs JSON feed");
  assert.ok(sweepRes.results.some((r) => r.channel === "x" && r.status === "need_login"), "primary x status stays honest");
  assert.ok(sweepRes.results.some((r) => r.channel === "x_fallback" && r.status === "ok" && r.hits === 1));
  assert.ok(sweepRes.results.some((r) => r.channel === "reddit_fallback" && r.status === "ok" && r.hits === 1));
  assert.ok(sweepRes.candidates.some((c) => c.url === "https://simonwillison.net/2026/Nov/10/agent-harness/"));

  let stdoutBuf = "";
  const exitCode = await sweepMain(
    ["--topic", "agent harness", "--domain", "agent-harnesses"],
    { stdout: { write: (s) => { stdoutBuf += s; } }, stderr: { write: () => {} } },
    { probeRunner: fakeProbe, fetcher: fakeFetcher, last30BinPath: "/nonexistent/last30days" },
  );
  assert.equal(exitCode, 0);
  assert.match(stdoutBuf, /^sweep-receipt: sha256:/m);
  assert.match(stdoutBuf, /\[S1\]/);

  assert.equal(sweepParseArgs(["--topic", " - --plan=/etc/passwd"])?.topic, "plan=/etc/passwd");
  assert.equal(sweepParseArgs(["subtitle", "https://youtu.be/abc", "--bogus"]), null);
  assert.throws(() => extractYoutubeSubtitle("https://www.youtube.com/redirect?q=http://169.254.169.254"), /direct youtube/);
});

test("spendByModel aggregates per-model token usage, cache hit ratio, and errors across Claude Code and Antigravity transcripts, and tedy compat --check --all --json runs read-only", async () => {
  const dir = tempDir("tedy-model-digest-");
  const claudeDir = join(dir, "claude");
  const agyDir = join(dir, "agy-brain");
  mkdirSync(join(claudeDir, "proj"), { recursive: true });
  mkdirSync(join(agyDir, "conv-1", ".system_generated", "logs"), { recursive: true });

  const nowIso = new Date().toISOString();
  writeFileSync(
    join(claudeDir, "proj", "s1.jsonl"),
    [
      JSON.stringify({
        type: "assistant",
        timestamp: nowIso,
        cwd: REPO,
        message: {
          id: "msg_1",
          model: "claude-opus-5-5",
          usage: { input_tokens: 1000, cache_creation_input_tokens: 500, cache_read_input_tokens: 8500, output_tokens: 10 },
        },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: nowIso,
        cwd: REPO,
        message: {
          id: "msg_1",
          model: "claude-opus-5-5",
          usage: { input_tokens: 1000, cache_creation_input_tokens: 500, cache_read_input_tokens: 8500, output_tokens: 400 },
        },
      }),
      JSON.stringify({
        type: "user",
        timestamp: nowIso,
        cwd: REPO,
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tu_1", is_error: true, content: "gate denied" }],
        },
      }),
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(agyDir, "conv-1", ".system_generated", "logs", "transcript.jsonl"),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      status: "ERROR",
      created_at: nowIso,
      model: "gemini-4-carbon-high",
      input_tokens: 2000,
      cache_read_tokens: 6000,
      output_tokens: 500,
    }) + "\n",
  );

  const parsed = await transcriptEntries(Date.now() - 60_000, claudeDir, [agyDir]);
  const byModel = spendByModel(parsed.items, Date.now() - 60_000);
  assert.equal(byModel["claude-opus-5-5"].calls, 1);
  assert.equal(byModel["claude-opus-5-5"].output, 400);
  assert.equal(byModel["claude-opus-5-5"].cacheHitPct, 85);
  assert.equal(byModel["claude-opus-5-5"].errors, 1);
  assert.equal(byModel["gemini-4-carbon-high"].calls, 1);
  assert.equal(byModel["gemini-4-carbon-high"].cacheHitPct, 75);
  assert.equal(byModel["gemini-4-carbon-high"].errors, 1);

  assert.equal(matchesScriptContract(`node ${TEDY_BIN} compat --check --all --json`, REPO), true);
  const forkRepo = tempDir("tedy-clean-fork-compat-");
  const compatRes = spawnSync(process.execPath, [TEDY_BIN, "compat", "--repo", forkRepo, "--check", "--all", "--json", "--no-network"], {
    cwd: forkRepo,
    encoding: "utf8",
    env: { ...process.env, PATH: "/usr/bin:/bin" },
  });
  assert.equal(compatRes.status, 0, compatRes.stderr);
  const compatJson = JSON.parse(compatRes.stdout);
  assert.equal(compatJson.ok, true);
  assert.equal(compatJson.hosts.length, 2);
});

test("studio renders zero-CDN Cockpit and Click-to-Annotate Decision Canvas HTML, and profile-guard-gate protects output paths", () => {
  const md = [
    "# Wave 2 Plan",
    "",
    "- Upgrade sweep v3 with 6 radar fields",
    "- Ship static HTML studio without daemons",
    "",
    "```js",
    "const danger = '</script><script>alert(1)</script>';",
    "```",
  ].join("\n");

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].kind, "heading");
  assert.equal(blocks[1].kind, "list");
  assert.equal(blocks[2].kind, "code");

  const canvasHtml = renderDecisionCanvasHtml({ title: "Wave 2 Plan", sourcePath: "plans/wave2.md", markdown: md });
  assert.match(canvasHtml, /<!DOCTYPE html>/);
  assert.doesNotMatch(canvasHtml, /<script[^>]+src=["']https?:/i);
  assert.doesNotMatch(canvasHtml, /alert\(1\)<\/script>/);
  assert.match(canvasHtml, /Copy Markdown Feedback/);

  const cockpitHtml = renderCockpitHtml({
    inspect: {
      version: "0.47.0",
      counts: { skills: 9, gates: 9, clis: 45, specs: 6, publicCards: 136 },
      skillBudgets: [{ id: "pm", chars: 8023, capChars: 9000, headroom: 977 }],
      recentGateFriction: { "git-gate:deny": 2 },
      staleKnowledgeCount: 0,
    },
    graph: { adrs: [{ id: "0071", title: "Unified CLI", authority: "governing", statusLine: "accepted", decisionBullets: [], governingHeads: ["0071"], predecessors: [], successors: [], livePaths: [] }], surfaceOverlaps: {}, moduleEdges: [] },
    sync: { ok: true, drifted: [], unlinkedProviders: [] },
    models: { "claude-opus-5-5": { calls: 10, input: 5000, cacheRead: 45000, output: 2000, cacheHitPct: 90, errors: 0 } },
    pendingText: "Nothing waits on the user.",
  });
  assert.match(cockpitHtml, /<!DOCTYPE html>/);
  assert.doesNotMatch(cockpitHtml, /<script[^>]+src=["']https?:/i);
  assert.match(cockpitHtml, /claude-opus-5-5/);

  const outDir = tempDir("tedy-studio-cli-");
  const planPath = join(outDir, "plan.md");
  const canvasOut = join(outDir, "canvas.html");
  writeFileSync(planPath, md);
  assert.equal(runStudioCli(["canvas", planPath, "--out", canvasOut]), 0);
  assert.equal(existsSync(canvasOut), true);

  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs studio cockpit --out ~/.gemini/GEMINI.md" } },
      { gemini: join(process.env.HOME, ".gemini") },
    ),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: `node bin/tedy.mjs studio canvas ${planPath} --out ${process.env.TEDY_CLAUDE_SETTINGS}` } },
    ),
    SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs studio cockpit --out /tmp/safe.html --out ~/.gemini/GEMINI.md" } },
      { gemini: join(process.env.HOME, ".gemini") },
    ),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs sweep subtitle https://youtu.be/abc --out ~/.gemini/GEMINI.md" } },
      { gemini: join(process.env.HOME, ".gemini") },
    ),
    AGY_SETTINGS_REASON,
  );
});
