import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadOrBuildGraph } from "../lib/kit-ctl.mjs";
import { checkAdrSymmetry, queryAdrGraph, queryImpact } from "../lib/kit-graph.mjs";
import { renderKitMapHtml } from "../lib/kit-graph-html.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const KIT_CTL = join(REPO, "scripts/kit-ctl.mjs");
const GRAPH = loadOrBuildGraph(REPO);

test("probe 1-4: topic and direct ADR queries separate governing, partially-amended, superseded, and archived ADRs", () => {
  const pubTopic = queryAdrGraph(GRAPH, "publish approval outbox AskUserQuestion");
  assert.equal(pubTopic.mode, "topic");
  const activeIds = pubTopic.activeMatches.map((m) => m.id);
  const histIds = pubTopic.historicalMatches.map((m) => m.id);
  assert.ok(activeIds.includes("0067"), "0067 must appear in active matches");
  for (const dead of ["0016", "0020", "0021"]) {
    assert.equal(activeIds.includes(dead), false, `superseded ${dead} must not appear in activeMatches`);
  }
  assert.ok(histIds.some((id) => ["0016", "0020", "0021"].includes(id)));

  const adr22 = queryAdrGraph(GRAPH, "0022");
  assert.equal(adr22.mode, "adr");
  assert.equal(adr22.adr.authority, "partially-amended");
  assert.ok(adr22.adr.successors.some((s) => s.id === "0062"));
  assert.ok(adr22.adr.successors.some((s) => s.id === "0067"));
  assert.ok(adr22.adr.governingHeads.includes("0067"));

  const adr15 = queryAdrGraph(GRAPH, "ADR-0015");
  assert.equal(adr15.adr.authority, "superseded");
  assert.ok(adr15.adr.governingHeads.includes("0023"));

  for (const archivedId of ["0009", "0013", "0017"]) {
    assert.equal(queryAdrGraph(GRAPH, archivedId).adr.authority, "archived");
  }
});

test("probe 5-11: surface overlap queries partition hot multi-ADR files, moved paths, and partial amendments accurately", () => {
  const gitGate = queryAdrGraph(GRAPH, "plugin/gates/git-gate.mjs");
  assert.equal(gitGate.mode, "surface");
  assert.deepEqual(gitGate.livingSpecs, ["docs/specs/gates.md"]);
  assert.equal(gitGate.headAdr.id, "0093");
  const govIds = gitGate.governingAdrs.map((a) => a.id);
  assert.ok(govIds.includes("0078") && govIds.includes("0075"));
  const amendIds = gitGate.partiallyAmendedAdrs.map((a) => a.id);
  const supIds = gitGate.historicalAdrs.map((a) => a.id);
  assert.ok(govIds.includes("0067") && govIds.includes("0064") && govIds.includes("0040"));
  assert.ok(amendIds.includes("0022") && amendIds.includes("0033") && amendIds.includes("0065"));
  assert.ok(supIds.includes("0015") && supIds.includes("0018") && supIds.includes("0019"));

  const movedBrowser = queryAdrGraph(GRAPH, "plugin/skills/dev/references/browser-driver.md");
  assert.equal(movedBrowser.mode, "surface");
  assert.equal(movedBrowser.target, "plugin/shared/browser-driver.md");
  assert.equal(movedBrowser.movedFrom.byAdr, "0061");

  const movedAppRun = queryAdrGraph(GRAPH, "plugin/skills/dev/references/running-the-app.md");
  assert.equal(movedAppRun.target, "plugin/shared/running-the-app.md");
  assert.equal(movedAppRun.movedFrom.byAdr, "0061");

  const adr10 = queryAdrGraph(GRAPH, "10");
  assert.equal(adr10.adr.authority, "partially-amended");
  assert.ok(adr10.adr.successors.some((s) => s.id === "0063"));
  assert.ok(adr10.adr.governingHeads.includes("0063"));

  const adr33 = queryAdrGraph(GRAPH, "0033");
  assert.equal(adr33.adr.authority, "partially-amended");
  for (const succ of ["0034", "0054", "0061"]) {
    assert.ok(adr33.adr.successors.some((s) => s.id === succ));
  }

  const adr65 = queryAdrGraph(GRAPH, "0065");
  assert.equal(adr65.adr.authority, "partially-amended");
  for (const succ of ["0066", "0067", "0068", "0069"]) {
    assert.ok(adr65.adr.successors.some((s) => s.id === succ));
  }

  const trackerTopic = queryAdrGraph(GRAPH, "tracker port openproject pack");
  assert.ok(trackerTopic.activeMatches.some((m) => m.id === "0025"));

  const adr30 = queryAdrGraph(GRAPH, "0030");
  assert.equal(adr30.adr.authority, "governing");
  assert.ok(adr30.adr.governingHeads.includes("0030"));

  const adr36 = queryAdrGraph(GRAPH, "0036");
  assert.equal(adr36.adr.authority, "partially-amended");
  assert.ok(adr36.adr.successors.some((s) => s.id === "0037"));

  for (const rec of GRAPH.adrs) {
    if (rec.authority === "governing" || rec.authority === "partially-amended") {
      assert.ok(rec.governingHeads.length >= 1, `ADR ${rec.id} (${rec.authority}) must resolve at least 1 governing head`);
    }
  }
});

test("probe 12-15: queryImpact captures Markdown/CLI string contracts, checkAdrSymmetry catches one-way edits, and map-html is self-contained", () => {
  const dpImpact = queryImpact(GRAPH, "plugin/shared/decision-points.md");
  assert.equal(dpImpact.directImporters.length, 0);
  assert.ok(dpImpact.skillAndDocCallers.length >= 10);
  assert.ok(dpImpact.skillAndDocCallers.some((c) => c.startsWith("plugin/skills/advisor/SKILL.md")));
  assert.ok(dpImpact.callees.some((c) => c.startsWith("plugin/scripts/publish-batch.mjs")));
  assert.ok(dpImpact.livingSpecs.includes("docs/specs/roles.md"));
  assert.ok(dpImpact.coveringTests.includes("plugin/tests/publish-gates.test.mjs"));

  const scImpact = queryImpact(GRAPH, "plugin/lib/script-contracts.mjs");
  assert.ok(scImpact.directImporters.includes("plugin/lib/gate-dispatch.mjs"));
  assert.ok(scImpact.hostSurfaces.includes("plugin/lib/antigravity-hook.mjs"));
  assert.ok(scImpact.coveringTests.includes("plugin/tests/script-contracts-and-firewall.test.mjs"));

  assert.deepEqual(checkAdrSymmetry(join(REPO, "docs/adr")), []);
  const tmpAdrDir = tempDir("tedy-adr-sym-");
  mkdirSync(tmpAdrDir, { recursive: true });
  cpSync(join(REPO, "docs/adr/0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md"), join(tmpAdrDir, "0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md"));
  writeFileSync(
    join(tmpAdrDir, "0099-sample-asymmetric.md"),
    "# 0099: Sample\n\nStatus: accepted 2026-12-05. Amends [ADR 0040](0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md).\n",
  );
  const symErrs = checkAdrSymmetry(tmpAdrDir);
  assert.equal(symErrs.length, 1);
  assert.match(symErrs[0], /ADR 0099.*ADR 0040/);

  const tmpInboundDir = tempDir("tedy-adr-sym-in-");
  mkdirSync(tmpInboundDir, { recursive: true });
  cpSync(join(REPO, "docs/adr/0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md"), join(tmpInboundDir, "0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md"));
  writeFileSync(
    join(tmpInboundDir, "0098-sample-inbound-only.md"),
    "# 0098: Sample inbound\n\nStatus: accepted 2026-12-05. Amended by [ADR 0040](0040-gates-let-a-proven-read-pass-and-read-a-substitution-as-one-word.md).\n",
  );
  const inSymErrs = checkAdrSymmetry(tmpInboundDir);
  assert.equal(inSymErrs.length, 1);
  assert.match(inSymErrs[0], /ADR 0098.*ADR 0040/);

  const xssHtml = renderKitMapHtml({ adrs: [{ id: "0001", authority: "governing", title: '</script>"x"', statusLine: "", decisionBullets: [], governingHeads: ["0001"], predecessors: [], successors: [], livePaths: [], historicalPaths: [] }], surfaceOverlaps: {}, moduleEdges: [] }, { skills: [], gates: [], clis: [], hosts: {} });
  assert.equal(xssHtml.includes("</script>\"x\""), false);
  assert.match(xssHtml, /&quot;/);

  const outHtml = join(tempDir("tedy-map-html-"), "kit-map.html");
  const htmlRes = spawnSync(process.execPath, [KIT_CTL, "map-html", outHtml, "--repo", REPO], { encoding: "utf8" });
  assert.equal(htmlRes.status, 0, htmlRes.stderr);
  const html = readFileSync(outHtml, "utf8");
  assert.match(html, /ADR Lineage & Authority/);
  assert.equal(/<(?:script|link)\b[^>]*\b(?:src|href)=["']https?:\/\//i.test(html), false);

  const cliAdrRes = spawnSync(process.execPath, [KIT_CTL, "adr", "0022", "--json", "--repo", REPO], { encoding: "utf8" });
  assert.equal(cliAdrRes.status, 0, cliAdrRes.stderr);
  assert.equal(JSON.parse(cliAdrRes.stdout).adr.id, "0022");
});
