import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { problems, render, specLines } from "../lib/evidence.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/evidence.mjs", import.meta.url));

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function png(width, height, { depth = 8, color = 0, interlace = 0, before = [], data, raw } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, 0, 0, interlace], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    ...before, chunk("IDAT", data ?? deflateSync(raw ?? Buffer.alloc((width + 1) * height))), chunk("IEND", Buffer.alloc(0))]);
}

function folder({ video = false } = {}) {
  const dir = tempDir("tedy-evidence-");
  mkdirSync(join(dir, "shots"));
  writeFileSync(join(dir, "shots", "phone.png"), png(390, 844));
  writeFileSync(join(dir, "shots", "desktop.png"), png(1280, 800));
  if (video) writeFileSync(join(dir, "shots", "flow.webm"), Buffer.from("not a real video"));
  return dir;
}

const seen = (extra = {}) => ({ title: "Save keeps the form open", where: "src/form.tsx:12", steps: ["Open the form", "Press `Save`"], expected: "A toast says saved", status: "seen", seen: "The toast appeared", media: [{ file: "shots/phone.png", caption: "after save" }], ...extra });
const notRun = (extra = {}) => ({ title: "Limit resets at midnight", expected: "The counter is 0 after midnight", status: "not-run", derived: "The reset job reads the server clock", reason: "The dev server has no way to move the clock", ...extra });
const manifest = (items = [seen(), notRun()], extra = {}) => ({ title: "Evidence for change 12", facts: [{ name: "Commit", value: "abc1234", url: "https://example.com/c/abc1234" }], setup: ["Start the app on port 3000"], items, ...extra });

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

test("iOS evidence pairs appearances per checkpoint and accepts explicit not-run reasons", () => {
  const dir = folder();
  const file = join(dir, "evidence.json");
  const check = (...items) => {
    writeFileSync(file, JSON.stringify(manifest(items)));
    return run(["check", file, "--ios"]);
  };
  const light = seen({ ios: "light" });
  const dark = seen({ ios: "dark", media: [{ file: "shots/dark.png" }] });
  copyFileSync(join(dir, "shots/phone.png"), join(dir, "shots/dark.png"));
  assert.match(check(seen()).stderr, /iOS checkpoint/);
  assert.match(check(light).stderr, /missing dark/);
  assert.match(check(light, dark).stderr, /same screenshot/);
  writeFileSync(join(dir, "shots/dark.png"), png(440, 956));
  assert.equal(check(light, dark).status, 0);
  assert.equal(run(["build", file, "--ios"]).status, 0);
  assert.match(readFileSync(join(dir, "evidence.html"), "utf8"), /iOS · light[\s\S]+iOS · dark/);
  assert.match(check(light, light, dark).stderr, /duplicate light/);
  writeFileSync(join(dir, "shots/dark.png"), png(440, 956).subarray(0, -12));
  assert.match(check(light, dark).stderr, /needs a PNG for dark/);
  writeFileSync(join(dir, "shots/dark.png"), "invalid");
  assert.match(check(light, dark).stderr, /needs a PNG for dark/);
  assert.equal(run(["build", file]).status, 1);
  writeFileSync(join(dir, "shots/dark.png"), png(440, 956));
  assert.match(check(light, { ...dark, where: "other" }).stderr, /missing light/);
  assert.match(check(light, { ...dark, ios: "unknown" }).stderr, /light or dark/);
  assert.equal(check(light, notRun({ ios: "dark", where: light.where })).status, 0);
  assert.equal(check(notRun({ ios: "light", where: "device" }), notRun({ ios: "dark", where: "device" })).status, 0);
});

test("iOS compares decoded pixels despite changes to metadata, compression, PNG filters or color format", () => {
  const dir = folder();
  const raw = Buffer.from([0, 10, 20, 0, 30, 40]);
  writeFileSync(join(dir, "shots/phone.png"), png(2, 2, { raw }));
  const report = manifest([seen({ ios: "light" }), seen({ ios: "dark", media: [{ file: "shots/dark.png" }] })]);
  const check = options => {
    writeFileSync(join(dir, "shots/dark.png"), png(2, 2, options));
    return problems(report, dir).join("\n");
  };
  for (const options of [
    { raw, before: [chunk("tEXt", Buffer.from("Comment\0copy"))] },
    { data: deflateSync(raw, { level: 0 }) },
    { raw: Buffer.from([1, 10, 10, 2, 20, 20]) },
    { raw: Buffer.from([3, 10, 15, 4, 20, 10]) },
    { interlace: 1, raw: Buffer.from([0, 10, 0, 20, 0, 30, 40]) },
    { color: 3, depth: 2, before: [chunk("PLTE", Buffer.from([10, 10, 10, 20, 20, 20, 30, 30, 30, 40, 40, 40]))], raw: Buffer.from([0, 16, 0, 176]) },
    { depth: 16, raw: Buffer.from([0, 10, 10, 20, 20, 0, 30, 30, 40, 40]) },
    { before: [chunk("IDAT", deflateSync(raw).subarray(0, 2))], data: deflateSync(raw).subarray(2) },
    { color: 6, raw: Buffer.from([0, 10, 10, 10, 255, 20, 20, 20, 255, 0, 30, 30, 30, 255, 40, 40, 40, 255]) },
  ]) assert.match(check(options), /same screenshot/);
  assert.equal(check({ raw: Buffer.from([0, 10, 20, 0, 30, 41]) }), "");
  assert.equal(check({ raw, before: [chunk("tRNS", Buffer.from([0, 20]))] }), "");
});

test("iOS check and build reject unreadable or oversized pixels even with correct chunk checksums", () => {
  const dir = folder();
  const file = join(dir, "evidence.json");
  const shot = join(dir, "shots/dark.png");
  const report = manifest([seen({ ios: "light" }), seen({ ios: "dark", media: [{ file: "shots/dark.png" }] })]);
  writeFileSync(file, JSON.stringify(report));
  for (const bytes of [
    png(1, 1, { data: Buffer.from("unreadable") }),
    png(1, 1, { raw: Buffer.from([0]) }),
    png(1, 1, { raw: Buffer.alloc(10000) }),
    png(1, 1, { raw: Buffer.from([5, 0]) }),
    png(1, 1, { color: 3 }),
    png(1, 1, { color: 3, before: [chunk("PLTE", Buffer.alloc(3))], raw: Buffer.from([0, 1]) }),
    png(1, 1, { before: [chunk("tRNS", Buffer.from([1, 0]))] }),
    png(1, 1, { depth: 3 }),
    png(1, 1, { data: Buffer.concat([deflateSync(Buffer.alloc(2)), Buffer.from([0])]) }),
    png(100000, 100000, { raw: Buffer.alloc(2) }),
  ]) {
    writeFileSync(shot, bytes);
    assert.match(problems(report, dir).join("\n"), /PNG.*dark.*shots\/dark\.png/);
  }
  writeFileSync(shot, png(1, 1, { data: Buffer.from("unreadable") }));
  report.items[1].media.push({ file: "shots/desktop.png" });
  writeFileSync(file, JSON.stringify(report));
  for (const args of [["check", file, "--ios"], ["build", file]]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PNG.*dark.*shots\/dark\.png/);
  }
  assert.equal(existsSync(join(dir, "evidence.html")), false);
});

test("Android appearance checks require distinct decoded PNGs and support explicit coverage gaps", () => {
  const dir = folder();
  const file = join(dir, "evidence.json");
  const shot = join(dir, "shots/dark.png");
  const light = seen({ android: "light" });
  const dark = seen({ android: "dark", media: [{ file: "shots/dark.png" }] });
  const save = (...items) => writeFileSync(file, JSON.stringify(manifest(items)));
  save(seen());
  assert.equal(run(["check", file]).status, 0);
  assert.match(run(["check", file, "--android"]).stderr, /Android checkpoint/);
  save(light);
  assert.match(run(["build", file]).stderr, /Android checkpoint.*missing dark/);
  save(light, dark);
  writeFileSync(shot, png(390, 844, { before: [chunk("tEXt", Buffer.from("Comment\0copy"))] }));
  assert.match(run(["check", file, "--android"]).stderr, /Android checkpoint.*same screenshot/);
  writeFileSync(shot, png(390, 844, { data: Buffer.from("invalid") }));
  assert.match(run(["build", file, "--android"]).stderr, /Android checkpoint.*needs a PNG for dark/);
  assert.equal(existsSync(join(dir, "evidence.html")), false);
  const raw = Buffer.alloc(391 * 844);
  raw[1] = 1;
  writeFileSync(shot, png(390, 844, { raw }));
  assert.equal(run(["check", file]).status, 0);
  assert.equal(run(["build", file, "--android"]).status, 0);
  assert.match(readFileSync(join(dir, "evidence.html"), "utf8"), /Android · light[\s\S]+Android · dark/);
  const blocked = notRun({ where: light.where, android: "dark" });
  save(light, blocked);
  assert.match(run(["check", file, "--android"]).stdout, /1 seen, 1 not run/);
  save(light, { ...blocked, reason: "" });
  assert.equal(run(["check", file, "--android"]).status, 1);
  save(light, { ...dark, android: "auto" });
  assert.match(run(["check", file]).stderr, /Android appearance must be light or dark/);
});

test("mixed reports pair each platform independently even when checkpoint names coincide", () => {
  const dir = folder();
  const file = join(dir, "evidence.json");
  const pair = key => [seen({ [key]: "light" }), seen({ [key]: "dark", media: [{ file: "shots/desktop.png" }] })];
  const ios = pair("ios");
  const android = pair("android");
  const check = (...items) => {
    writeFileSync(file, JSON.stringify(manifest(items)));
    return run(["check", file, "--ios", "--android"]);
  };
  assert.equal(check(...ios, ...android, seen()).status, 0);
  assert.match(check(...ios).stderr, /at least one Android checkpoint/);
  assert.match(check(...android).stderr, /at least one iOS checkpoint/);
  const split = check(ios[0], android[1]);
  assert.match(split.stderr, /iOS checkpoint.*missing dark/);
  assert.match(split.stderr, /Android checkpoint.*missing light/);
  assert.match(check(...ios.map(item => ({ ...item, android: item.ios }))).stderr, /both ios and android/);
  assert.match(check(...ios, ...android, android[1]).stderr, /Android checkpoint.*duplicate dark/);
});

test("build writes one self-contained HTML file beside the manifest", () => {
  const dir = folder({ video: true });
  const file = join(dir, "evidence.json");
  writeFileSync(file, JSON.stringify(manifest([seen({ media: [{ file: "shots/phone.png" }, { file: "shots/desktop.png" }, { file: "shots/flow.webm", caption: "The toast appears at 0:02" }] }), notRun()])));
  const built = run(["build", file, "--lang", "en"]);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /2 item\(s\), 1 seen, 1 not run/);
  const html = readFileSync(join(dir, "evidence.html"), "utf8");
  assert.match(html, /<figure class="narrow">.*390×844 px · 1 KB · click to enlarge/);
  assert.match(html, /<figure class="wide">.*1280×800 px/);
  assert.match(html, /<video controls preload="metadata" src="data:video\/webm;base64,/);
  assert.equal(html.match(/src="data:image\/png;base64,/g).length, 2);
  assert.doesNotMatch(html, /src="(?!data:)/);
  assert.doesNotMatch(html, /<script|<link/);
  assert.match(html, /Press <code>Save<\/code>/);
  assert.match(html, /1 run · 1 not run/);
});

test("an item that was not run is shown as derived from code, never as seen", () => {
  const dir = folder();
  const html = render(manifest([notRun({ media: [{ file: "shots/desktop.png" }] })]), dir, "en");
  assert.match(html, /<th>Derived from code<\/th><td>The reset job reads the server clock/);
  assert.match(html, /<th>Why it was not run<\/th>/);
  assert.match(html, /Context only, not evidence/);
  assert.doesNotMatch(html, /<th>Seen<\/th>/);
  assert.doesNotMatch(html, /A\. Run in the app/);
});

test("labels follow the language and text cannot inject markup", () => {
  const dir = folder();
  const html = render(manifest([seen({ title: "<script>alert(1)</script>", media: [{ file: "shots/phone.png", caption: '"><img src=x>' }] })]), dir, "vi");
  assert.match(html, /<html lang="vi">/);
  assert.match(html, /<th>Đã thấy<\/th>/);
  assert.match(html, /Đã chạy trên app/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x>/);
});

test("the manifest is refused when the evidence does not back its claim", () => {
  const dir = folder();
  const refused = (items, pattern, extra) => assert.match(problems(manifest(items, extra), dir).join("\n"), pattern);
  assert.deepEqual(problems(manifest(), dir), []);
  refused([seen({ media: [] })], /items\[0\]\.media: an item marked "seen" needs at least one screenshot, video or text file/);
  refused([seen({ seen: undefined })], /items\[0\]\.seen: text is missing/);
  refused([notRun({ reason: " " })], /items\[0\]\.reason: text is missing/);
  refused([notRun({ seen: "It worked" })], /items\[0\]\.seen: an item that was not run has nothing seen/);
  refused([seen({ reason: "x" })], /items\[0\]\.reason: belongs to a "not-run" or "error" item/);
  refused([seen({ status: "passed" })], /items\[0\]\.status: must be "seen", "fail", "not-run" or "error"/);
  refused([seen({ media: [{ file: "shots/missing.png" }] })], /shots\/missing\.png does not exist/);
  refused([seen({ media: [{ file: "../outside.png" }] })], /must be a relative path inside the manifest's folder/);
  refused([seen({ media: [{ file: join(dir, "shots", "phone.png") }] })], /must be a relative path inside the manifest's folder/);
  refused([seen({ media: [{ file: "shots" }] })], /must end in \.png/);
  refused([seen({ verdict: "pass" })], /items\[0\]: unknown key "verdict"/);
  refused([seen({ link: "http://example.com/a" })], /items\[0\]\.link: must be an https URL/);
  refused([seen({ link: "https://user:word@example.com/a" })], /items\[0\]\.link: must be an https URL without a user or password/);
  refused([seen({ steps: "Open the form" })], /items\[0\]\.steps: must be a list/);
  refused(["a string"], /items\[0\]: must be an object/);
  refused([], /items: at least one item is needed/);
  refused([seen()], /manifest: unknown key "note"/, { note: "x" });
  assert.match(problems(manifest([seen()]), dir, 10).join("\n"), /media: 0\.0 MB in total, above the 0 MB limit/);
  assert.deepEqual(problems([], dir), ["the manifest is not a JSON object"]);
});

test("text shaped like a secret is refused, a wallet address is not", () => {
  const dir = folder();
  const token = ["gh", "p_", "a1B2".repeat(9)].join("");
  const hex = "0123456789abcdef".repeat(2);
  const jwt = ["eyJ", "hbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxIn0", ".", "c2ln"].join("");
  for (const value of [token, hex, jwt, `Bearer ${"x".repeat(20)}`, `0x${hex}${hex}`, `key_${hex}`, `0:${hex}${hex}`]) {
    assert.match(problems(manifest([seen({ seen: `The header was ${value}` })]), dir).join("\n"), /items\[0\]\.seen: holds text shaped like a secret/, value.slice(0, 6));
  }
  assert.match(problems(manifest([seen({ media: [{ file: "shots/phone.png", caption: token }] })]), dir).join("\n"), /media\[0\]\.caption: holds text shaped like a secret/);
  assert.match(problems(manifest([seen()], { facts: [{ name: "Key", value: hex }] }), dir).join("\n"), /facts\[0\]\.value: holds text shaped like a secret/);
  assert.deepEqual(problems(manifest([seen({ seen: `Sent to 0x${"ab12".repeat(10)} at commit abc1234` })]), dir), []);
});

test("check validates without writing, and a refusal exits non-zero with every problem listed", () => {
  const dir = folder();
  const good = join(dir, "good.json");
  writeFileSync(good, JSON.stringify(manifest()));
  const checked = run(["check", good]);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /evidence: ok, 2 item\(s\), 1 seen, 1 not run/);
  assert.equal(existsSync(join(dir, "good.html")), false);
  const bad = join(dir, "bad.json");
  writeFileSync(bad, JSON.stringify(manifest([seen({ media: [] }), notRun({ reason: undefined })])));
  const refused = run(["build", bad, "--lang", "en"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refused, 2 problem\(s\)/);
  assert.equal(existsSync(join(dir, "bad.html")), false);
  assert.equal(run(["build"]).status, 2);
  assert.equal(run(["build", join(dir, "absent.json")]).status, 1);
});

test("a failed item needs what was seen and its media, and is shown as failed ahead of the other groups", () => {
  const dir = folder();
  const failed = seen({ status: "fail", title: "Header stays in view", media: [{ file: "shots/phone.png", caption: "after a scroll", marks: [{ x: 10, y: 20, width: 300, height: 40, label: "the header row is gone" }] }] });
  assert.deepEqual(problems(manifest([failed]), dir), []);
  assert.ok(problems(manifest([{ ...failed, media: [] }]), dir).some((line) => /marked "fail" needs at least one screenshot, video or text file/.test(line)));
  assert.ok(problems(manifest([{ ...failed, reason: "no clock" }]), dir).some((line) => /belongs to a "not-run" or "error" item/.test(line)));
  assert.ok(problems(manifest([{ ...failed, status: "failed" }]), dir).some((line) => /must be "seen", "fail", "not-run" or "error"/.test(line)));
  const html = render(manifest([seen(), failed, notRun()]), dir, "en");
  assert.match(html, /3 items · 1 run · 1 not run · 1 failed/);
  assert.match(html, /class="card fail"/);
  assert.match(html, /class="chip fail">Failed in the app</);
  assert.ok(html.indexOf("Failed in the app (1)") > 0 && html.indexOf("Failed in the app (1)") < html.indexOf("A. Run in the app (1)"));
  assert.match(render(manifest([failed]), dir, "vi"), /Rớt trên app \(1\)/);
  assert.doesNotMatch(render(manifest(), dir, "en"), /failed/i);
});

test("a spec.md beside the manifest makes every numbered line owe a place in checks.md", () => {
  const dir = folder();
  const lines = () => problems(manifest(), dir).join("\n");
  assert.equal(lines(), "");
  writeFileSync(join(dir, "spec.md"), "S1 The form saves\n- S2 The header stays in view\nS10 The counter resets\n");
  assert.match(lines(), /spec\.md: S1 is not in checks\.md/);
  assert.match(lines(), /add it beside the check that covers it, under Unclear, or under Not checked with the reason/);
  writeFileSync(join(dir, "checks.md"), "1. Save keeps the form open [S1]\n2. Counter [S10]\n");
  assert.doesNotMatch(lines(), /S1 is not|S10 is not/);
  assert.match(lines(), /spec\.md: S2 is not in checks\.md/);
  writeFileSync(join(dir, "checks.md"), "1. Save [S1]\n2. Counter [S10]\n\n## Not checked\n- S2: the table never scrolled\n");
  assert.equal(lines(), "");
  writeFileSync(join(dir, "spec.md"), "The form saves\n");
  assert.match(lines(), /spec\.md: holds no numbered line/);
  writeFileSync(join(dir, "checks.md"), "nothing\n");
  writeFileSync(join(dir, "spec.md"), "**S1** a\n1. S2 b\n| S3 | c |\n### S4 d\n- `S5` e\n> S6 f\nSee S7 for more\n");
  assert.deepEqual(specLines(dir), { ids: ["S1", "S2", "S3", "S4", "S5", "S6"], missing: ["S1", "S2", "S3", "S4", "S5", "S6"] });
});

test("check and build say how many items carry a video and how many spec lines came back", () => {
  const dir = folder({ video: true });
  const file = join(dir, "evidence.json");
  writeFileSync(file, JSON.stringify(manifest([seen({ media: [{ file: "shots/flow.webm", caption: "The toast appears at 0:02" }, { file: "shots/phone.png" }] }), seen(), notRun()])));
  assert.match(run(["check", file]).stdout, /3 item\(s\), 2 seen, 1 not run, 1 with video\n/);
  writeFileSync(join(dir, "spec.md"), "S1 a\nS2 b\n");
  writeFileSync(join(dir, "checks.md"), "1. a [S1]\n2. b [S2]\n");
  assert.match(run(["check", file]).stdout, /1 with video, 2 of 2 spec lines in checks\.md\n/);
  writeFileSync(join(dir, "checks.md"), "1. a [S1]\n");
  const refused = run(["build", file, "--lang", "en"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /spec\.md: S2 is not in checks\.md/);
});

test("a cited contact sheet brings its video into the report, once", () => {
  const dir = folder({ video: true });
  const file = join(dir, "evidence.json");
  copyFileSync(join(dir, "shots/phone.png"), join(dir, "shots/flow.contact-sheet.png"));
  copyFileSync(join(dir, "shots/phone.png"), join(dir, "shots/alone.contact-sheet.png"));
  writeFileSync(file, JSON.stringify(manifest([seen({ media: [{ file: "shots/flow.contact-sheet.png", caption: "The rows narrow at 0:01" }] }), seen({ media: [{ file: "shots/alone.contact-sheet.png" }] }), notRun()])));
  assert.match(run(["check", file]).stdout, /1 with video \(1 attached to its contact sheet\)\n/);
  const built = run(["build", file, "--lang", "en"]);
  assert.equal(built.status, 0);
  assert.equal(readFileSync(join(dir, "evidence.html"), "utf8").split("<video").length - 1, 1);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).items[0].media, [{ file: "shots/flow.contact-sheet.png", caption: "The rows narrow at 0:01" }]);
  assert.match(readFileSync(join(dir, "evidence.html"), "utf8"), /<video[^>]*><\/video>[\s\S]{0,200}The rows narrow at 0:01/);
  writeFileSync(file, JSON.stringify(manifest([seen({ media: [{ file: "shots/flow.contact-sheet.png" }, { file: "shots/flow.webm", caption: "The toast appears at 0:02" }] }), notRun()])));
  assert.match(run(["check", file]).stdout, /1 with video\n/);
  run(["build", file, "--lang", "en"]);
  assert.equal(readFileSync(join(dir, "evidence.html"), "utf8").split("<video").length - 1, 1);
});

test("a recorded video is used or gone, and says what to watch", () => {
  const dir = folder({ video: true });
  const lines = (items) => problems(manifest(items), dir).join("\n");
  assert.match(lines([seen(), notRun()]), /shots\/flow\.webm: a video no item cites; put it in the media of the check it proves with a caption, or delete it/);
  assert.match(lines([seen({ media: [{ file: "shots/flow.webm" }] }), notRun()]), /items\[0\]\.media\[0\]\.caption: a video needs a caption that says what to watch for and at which second/);
  assert.equal(lines([seen({ media: [{ file: "shots/flow.webm", caption: "The toast appears at 0:02" }] }), notRun()]), "");
  writeFileSync(join(dir, "shots", "flow.contact-sheet.png"), readFileSync(join(dir, "shots", "phone.png")));
  const file = join(dir, "evidence.json");
  writeFileSync(file, JSON.stringify(manifest([seen({ media: [{ file: "shots/flow.contact-sheet.png" }] }), notRun()])));
  const refused = run(["check", file]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /items\[0\]\.media\[1\]\.caption: a video needs a caption/);
  mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "pkg", "demo.webm"), "x");
  assert.doesNotMatch(lines([seen({ media: [{ file: "shots/flow.webm", caption: "The toast appears at 0:02" }] }), notRun()]), /demo\.webm/);
});

test("a fail may point at what is wrong: a mark on a screenshot, drawn by the report just outside its numbers", () => {
  const dir = folder();
  const fail = (media) => seen({ status: "fail", title: "Count under All time", media });
  const lines = (media) => problems(manifest([fail(media)]), dir).join("\n");
  const mark = (extra = {}) => ({ x: 39, y: 211, width: 78, height: 42, label: "shows 4 of 4; spec: no count", ...extra });
  assert.equal(lines([{ file: "shots/phone.png" }]), "");
  assert.equal(lines([{ file: "shots/phone.png", marks: [mark()] }]), "");
  assert.match(problems(manifest([seen({ media: [{ file: "shots/phone.png", marks: [mark()] }] })]), dir).join("\n"), /items\[0\]\.media\[0\]\.marks: a mark points at what is wrong, so only a "fail" item carries one/);
  assert.match(lines([{ file: "shots/phone.png", marks: [mark({ x: 380 })] }]), /marks\[0\]: reaches outside the screenshot \(390×844 px\)/);
  assert.match(lines([{ file: "shots/phone.png", marks: [mark({ width: 0 })] }]), /marks\[0\]: x, y, width and height are numbers of pixels/);
  assert.match(lines([{ file: "shots/phone.png", marks: [mark({ label: " " })] }]), /marks\[0\]\.label/);
  assert.match(lines([{ file: "shots/phone.png", marks: [mark({ colour: "red" })] }]), /marks\[0\]: unknown key "colour"/);
  assert.match(lines([{ file: "shots/phone.png", marks: "here" }]), /marks: must be a list/);
  assert.equal(lines([{ file: "shots/phone.png", marks: [mark({ x: 311.6, y: 801.5, width: 78.9, height: 42.9 })] }]), "");
  copyFileSync(join(dir, "shots/desktop.png"), join(dir, "shots/flow.contact-sheet.png"));
  assert.match(lines([{ file: "shots/flow.contact-sheet.png", marks: [mark()] }]), /marks: a mark goes on a PNG screenshot of the page, never on a video, a contact sheet/);
  const html = render(manifest([fail([{ file: "shots/phone.png", caption: "Stamps tab", marks: [mark(), mark({ x: 0, y: 4, width: 390, height: 20, label: "second place" }), mark({ x: 300, label: "a <b> & more" })] }])]), dir, "en");
  assert.match(html, /<span class="mark" style="left:10%;top:25%;width:20%;height:4\.98%"><b>1<\/b><\/span>/);
  assert.match(html, /<figcaption><span class="note"><b>1<\/b>shows 4 of 4; spec: no count<\/span><span class="note"><b>2<\/b>second place<\/span><span class="note"><b>3<\/b>a &lt;b&gt; &amp; more<\/span>Stamps tab/);
  assert.match(html, /<span class="mark low edge" style="left:0%;top:0\.47%;width:100%;height:2\.37%"><b>2<\/b><\/span>/);
  assert.match(html, /<span class="mark edge" style="left:76\.92%;top:25%;width:20%;height:4\.98%"><b>3<\/b><\/span>/);
  assert.equal(html.split('<span class="mark').length - 1, 3);
  assert.match(html, /<label for="m1-1" class="marked" style="--fit:240px;--full:390px">/);
  assert.match(html, /\.mark\{position:absolute;box-sizing:content-box;margin:-5px;padding:3px;border:2px solid #dc2626;/);
  assert.doesNotMatch(render(manifest(), dir, "en"), /<span class="mark|class="marked"/);
});

test("a result no picture can show is cited as a text file: short, captioned, from the evidence folder, printed as text", () => {
  const dir = folder();
  const lines = (text, media = {}, item = {}) => {
    writeFileSync(join(dir, "reply.txt"), text);
    return problems(manifest([seen({ media: [{ file: "reply.txt", caption: "line 1: the server refused the order", ...media }], ...item })]), dir).join("\n");
  };
  const reply = "POST /orders 422\n{\"error\":\"<b>limit</b>\",\"tx\":\"0x" + "ab12".repeat(16) + "\"}\n";
  assert.equal(lines(reply), "");
  for (const name of ["run.log", "reply.json"]) {
    writeFileSync(join(dir, name), "exit 1\n");
    assert.equal(lines(reply, { file: name }), "");
  }
  assert.match(lines(reply, { caption: undefined }), /media\[0\]\.caption: a text file needs a caption that says which line to read and what it shows/);
  assert.match(lines(reply, { marks: [{ x: 1, y: 1, width: 10, height: 10, label: "wrong" }] }, { status: "fail" }), /marks: a mark goes on a PNG screenshot of the page/);
  assert.match(lines(" \n"), /reply\.txt holds no text/);
  assert.equal(lines("a line\n".repeat(2925)), "");
  assert.match(lines("a line\n".repeat(3000)), /reply\.txt is 21 KB, above the 20 KB limit of a text file; keep the lines that matter/);
  assert.match(lines("a\0b\0c\n"), /reply\.txt is not plain UTF-8 text/);
  assert.match(lines(Buffer.from([0x64, 0xe9, 0x6a, 0xe0, 0x0a])), /reply\.txt is not plain UTF-8 text/);
  assert.match(lines("a".repeat(20_481)), /reply\.txt is 21 KB, above the 20 KB limit/);
  const elsewhere = join(tempDir("tedy-evidence-elsewhere-"), "own.txt");
  writeFileSync(elsewhere, "exit 1\n");
  symlinkSync(elsewhere, join(dir, "link.txt"));
  symlinkSync(join(dir, "run.log"), join(dir, "same.txt"));
  assert.match(lines(reply, { file: "link.txt" }), /media\[0\]\.file: must be a relative path inside the manifest's folder, and no link to a file elsewhere/);
  assert.equal(lines(reply, { file: "same.txt" }), "");
  lines(`\u001b[31m${reply}\u001b[0m`);
  const html = render(manifest([seen({ media: [{ file: "reply.txt", caption: "line 1: the server refused the order" }] })]), dir, "en");
  assert.match(html, /<figure class="wide"><pre>\nPOST \/orders 422\n\{&quot;error&quot;:&quot;&lt;b&gt;limit&lt;\/b&gt;&quot;,[^<]*<\/pre><figcaption>line 1: the server refused the order<span class="meta">saved [^<]* · 1 KB · secrets of a known shape are masked, long codes shortened<\/span>/);
  assert.doesNotMatch(html, /<b>limit|data:text|\u001b/);
});

test("the report masks the secrets of a text file and keeps both ends of a long code", () => {
  const dir = folder();
  const printed = (text) => {
    writeFileSync(join(dir, "reply.txt"), text);
    const page = manifest([seen({ media: [{ file: "reply.txt", caption: "line 1: the reply" }] })]);
    assert.deepEqual(problems(page, dir), []);
    const html = render(page, dir, "en");
    return [/<pre>\n([\s\S]*?)<\/pre>/.exec(html)[1].replaceAll("&quot;", '"').replaceAll("&#39;", "'"), html.includes("secrets of a known shape are masked, long codes shortened")];
  };
  const hex = "0123456789abcdef";
  const random = "q1W2e3R4t5Y6u7I8o9P0a1S2d3F4g5H6j7";
  const base64 = "6cvzZ/Rk1JtXo2m+" + "PqL8sYw3dNb7uEa/" + "VfG5hTi9KjA=";
  const word = "hunter" + "2026";
  for (const [line, left] of [
    [`tx 0x${hex.repeat(4)}`, "tx 0x0123…cdef"],
    [`to EQ${random}Zz9988776655`, "to EQq1…6655"],
    [`auth_date=1&hash=${hex.repeat(4)}`, "auth_date=1&amp;hash=0123…cdef"],
    [`authorization: Bearer ${random}`, "authorization: ***"],
    [`Cookie: theme=dark; sid=a1b2c3d4e5f6`, "Cookie: ***; sid=***"],
    [`Cookie: a="qu0ted v4lue"; b=z9y8x7w6`, "Cookie: ***; b=***"],
    [`curl -H 'Cookie: a=1111; b=z9y8x7w6' -H 'Accept: a/b'`, "curl -H 'Cookie: ***; b=***' -H 'Accept: a/b'"],
    [`"set-cookie": ["sid=a1b2c3d4e5f6; Path=/; SameSite=Strict", "refresh=z9y8x7w6; Priority=High"]`, `"set-cookie": ["sid=***; Path=/; SameSite=Strict", "refresh=***; Priority=High"]`],
    [`{"name":"authorization","value":"Bearer abc123def456"},{"name": "x-api-key",\n              "value": "k_7h2Jd82kQm"},{"name":"accept","value":"text/html"}`, `{"name":"authorization","value":"***"},{"name": "x-api-key",\n              "value": "***"},{"name":"accept","value":"text/html"}`],
    [`{"name":"cookie","value":"sid=a1b2c3; theme=dark"},"cookies":[{"name":"sid","value":"a1b2c3"},{"name":"t","value":"x"}]`, `{"name":"cookie","value":"sid=***; theme=***"},"cookies":[{"name":"sid","value":"***"},{"name":"t","value":"***"}]`],
    [`authorization: tma query_id=AAH1&user=7`, "authorization: ***"],
    [`authorization: Bearer k9x2m4p7q1w8\n{"device":"d1","session":"k9x2m4p7q1w8"}`, `authorization: ***\n{"device":"d1","session":"***"}`],
    [`Set-Cookie: sid=k9x2m4p7q1w8; lang=vi-VN\nGET /ws?sid=k9x2m4p7q1w8&lang=vi-VN`, "Set-Cookie: ***; lang=***\nGET /ws?sid=***&amp;lang=vi-VN"],
    [`"cookie: a=1234\\r\\nset-cookie: sid=k9x2m4p7q1w8"`, `"cookie: ***\\r\\nset-cookie: ***"`],
    [`x-session-id: ${"18udqro4vksjyrgxql2u0wja9wcqyjwd"}`, "x-session-id: 18ud…yjwd"],
    [`{"signature":"${base64}"}`, `{"signature":"6cvz…KjA="}`],
    [`key = ${base64.slice(0, 40)}`, "key = 6cvz…hTi9"],
    [`{"privateKey":"${base64}","secret_key":"${word}"}`, `{"privateKey":"***","secret_key":"***"}`],
    [`POST /login {"user":"an","pass":"${word}"}\npasswd=${word}\npwd: ${word}\nmật khẩu: ${word}`, `POST /login {"user":"an","pass":"***"}\npasswd=***\npwd: ***\nmật khẩu: ***`],
    [`curl -s -u admin:${word} https://x.example/y`, "curl -s -u admin:*** https://x.example/y"],
    [`curl -sku admin:${word} https://x.example/y\ncurl -u admin:'${word}' https://x.example/y`, "curl -sku admin:*** https://x.example/y\ncurl -u admin:'***' https://x.example/y"],
    [`GPG_PASSPHRASE=${word}\nkeyPassphrase: "${word}"\nprivate key: ${word}\nDB_PASS: ${word}\nPASS=${word}`, 'GPG_PASSPHRASE=***\nkeyPassphrase: "***"\nprivate key: ***\nDB_PASS: ***\nPASS=***'],
    [`aws_secret_access_key = ${word}/K7MDENG/bPx\nSecretAccessKey: ${word}`, "aws_secret_access_key = ***\nSecretAccessKey: ***"],
    [`{"name":"DB_PASS","value":"${word}"}\n- name: DB_PASSWORD\n  value: ${word}\n- name: REGION\n  value: ${word.slice(0, 5)}7`, `{"name":"DB_PASS","value":"***"}\n- name: DB_PASSWORD\n  value: ***\n- name: REGION\n  value: ${word.slice(0, 5)}7`],
    [`${base64}\nkeys: A, ${base64}\n| ${base64} |`, "6cvz…KjA=\nkeys: A, 6cvz…KjA=\n| 6cvz…KjA= |"],
    [`auth: { user: 'shop@example.com', pass: '${word}' }\nsmtp:\n  pass: ${word}\nPass: ${word}\nPASS: "${word}"`, "auth: { user: 'shop@example.com', pass: '***' }\nsmtp:\n  pass: ***\nPass: ***\nPASS: \"***\""],
    ...["pass", "Pass", "passwd", "PASSWD", "pwd", "PWD", "Secret Key", "auth key", "AUTH KEY", "PRIVATE KEY", "mật khẩu", "MẬT KHẨU", "DB_PASS"].map((name) => [`${name}: ${word}`, `${name}: ***`]),
    [`PASS: "${word}"`, 'PASS: "***"'],
    [`PASS: login pass=${word}`, "PASS: login pass=***"],
    [`pass=${word.toUpperCase()}`, "pass=***"],
    [`secret_key: string-${word}`, "secret_key: ***"],
    [`redis://:${word}@cache:6379/0`, "redis://:***@cache:6379/0"],
    ["token: 12500000 sent\nbalance 12500000", "token: *** sent\nbalance 12500000"],
    [`{"token":"${"jetton"}-usdt"}\nroute /swap/jetton-usdt opened`, '{"token":"***"}\nroute /swap/jetton-usdt opened'],
    [`GET https://api.telegram.org/bot${"123456789:AA" + "q1W2e3R4t5Y".repeat(3)}/getMe`, "GET https://api.telegram.org/bot***/getMe"],
    [`x-session-id: ${random}`, "x-session-id: q1W2…H6j7"],
    [`x-session-id: ${"q1W2abcdefgh" + "Z9x8ijklmnop" + "Q7v6R5t4"}`, "x-session-id: q1W2…R5t4"],
    [`request: {cookie=[a[b]=1; sid=k9x2m4p7q1w8]}`, "request: {cookie=***; sid=***]}"],
  ]) assert.deepEqual(printed(`${line}\n`), [`${left}\n`, true]);
  const pem = printed(`key\n-----BEGIN ${"PRIVATE KEY"}-----\n${"MIIEvQIBADANBgkqhkiG9w0BAQEFAASC".repeat(2)}\nAb+/${random}\n-----END ${"PRIVATE KEY"}-----\nend\n`)[0];
  assert.equal(pem, "key\n***\nend\n");
  for (const plain of [
    'POST /orders 422\n{"id":"7f0c1f6e-3b0b-4c58-9d43-0f6b9ac1d0f3"}\n',
    "useWithdrawConfirmationDialogController is not a function\n",
    "at /features/wallet/withdraw-confirmation-dialog-V2-controller.test.ts:10:5\n",
    "chunk-7f3a9b2c-WithdrawConfirmationDialogController.js 404\n",
    `to 0x${"Ab12".repeat(10)}\n`,
    "document.cookie = n; const total=sum(items);\n",
    '[{"name":"token_symbol","value":"TON"},{"name":"Token amount","value":"1,250.50"},{"name":"password","value":""}]\n',
    "\nHTTP 500\n",
    'POST /swap {"token":"USDT","toToken":"tsTON","amount":"12.5"}\n',
    "GET /me authorization: missing\ncookie: none\nstatus=401 token=missing path=/orders\n",
    "cookie=absent method=POST path=/orders status=500\n",
    "client_secret: (set)\nauthorization: Bearer (none)\n",
    "Password: must be at least 8 characters\npassword: required\n",
    "pass: 2553\nPASS: login works\nbypass: step2\n",
    "secretKey: undefined\nprivateKey: string;\npassphrase: null\n",
    "--- PASS: TestOAuth2Flow (0.00s)\nPASS: login_v2\nfirst pass: 120ms\nsecond pass: 90MS\nrunning TestOAuth2Flow done\n",
    '{"hasPassphrase":true,"wallets":2}\nrequiresPassphrase: false\n',
    '- name: DEFAULT_TOKEN\n  value: "USDT"\n- name: MAX_TOKEN\n  value: 4096\n- name: PWD\n  value: /workspace/app2\nname: tests_pass\nvalue: 0.9312\n{"name":"PWD","value":"/srv/node/app2"}\n',
    "Assets/Contents3/MiniApp/WalletKit/TonConnect\n",
    'GET: /api/v1/Accounts/12345/Orders/67890\npath: /storage/emulated/0/DCIM/Camera/IMG20241119\n"key": "uploads/2024/11/19/UserId8841/IMG0001"\n',
    'next="/wallet/TransferHistory/Step2/details/summary"\n',
  ]) assert.deepEqual(printed(plain), [plain, false]);
});

test("a check that ran says how it got there: a seen or fail item without steps is refused", () => {
  const dir = folder();
  const lines = (item) => problems(manifest([item]), dir).join("\n");
  assert.match(lines(seen({ steps: undefined })), /items\[0\]\.steps: an item marked "seen" needs the steps that led to what its media shows, in order/);
  assert.match(lines(seen({ steps: [] })), /items\[0\]\.steps: an item marked "seen" needs the steps/);
  assert.match(lines(seen({ status: "fail", steps: undefined, media: [{ file: "shots/phone.png", marks: [{ x: 1, y: 1, width: 10, height: 10, label: "wrong" }] }] })), /items\[0\]\.steps: an item marked "fail" needs the steps/);
  assert.equal(lines(seen()), "");
  assert.equal(lines(notRun()), "");
});
