import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blobHash, overrideStatus, pinOverride, rebaseOverride, resolveRebase } from "../lib/override-base-pins.mjs";
import { rebaseReport } from "../lib/profile.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PROFILE_SCRIPT = new URL("../lib/profile.mjs", import.meta.url).pathname;
const PATH = "style/x.md";
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

function kit(text) {
  const repo = tempDir("tedy-kit-repo-");
  git(repo, "init", "-q", "-b", "main");
  const shared = join(repo, "plugin", "shared");
  mkdirSync(join(shared, "style"), { recursive: true });
  const change = (next, subject) => {
    writeFileSync(join(shared, PATH), next);
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", subject);
    return git(repo, "rev-parse", "--short", "HEAD");
  };
  change(text, "add the sample");
  return { repo, shared, change };
}

function setup(kitText, mine) {
  const k = kit(kitText);
  const dir = tempDir("tedy-overlay-profile-");
  mkdirSync(join(dir, "style"));
  writeFileSync(join(dir, PATH), mine);
  const opts = { dir, shared: k.shared, stateDir: tempDir("tedy-overlay-state-") };
  const status = () => overrideStatus([PATH], opts)[0];
  const override = () => readFileSync(join(dir, PATH), "utf8");
  return { ...k, dir, opts, status, override };
}

const pins = (dir) => JSON.parse(readFileSync(join(dir, "overrides.json"), "utf8"));

test("an override with no recorded base is named, and rebase refuses instead of guessing one", () => {
  const s = setup("A\nB\n", "A\nB\nmine\n");
  assert.deepEqual(s.status(), { path: PATH, status: "unpinned", detail: "no base recorded; run `profile.mjs pin style/x.md` after checking it" });
  assert.throws(() => rebaseOverride(PATH, s.opts), /no base recorded; run `profile\.mjs pin style\/x\.md` after checking it; rebase never guesses a base/);
  assert.equal(s.override(), "A\nB\nmine\n");
});

test("pin records the kit file's blob and commit in overrides.json, never in the override, and doctor lists the kit commits since", () => {
  const s = setup("A\nB\n", "A\nB\nmine\n");
  const base = pinOverride(PATH, s.opts);
  const head = git(s.repo, "rev-parse", "HEAD");
  assert.deepEqual(pins(s.dir), { [PATH]: { blob: blobHash("A\nB\n"), commit: head } });
  assert.equal(git(s.repo, "rev-parse", `HEAD:plugin/shared/${PATH}`), base.blob);
  assert.equal(s.override(), "A\nB\nmine\n");
  assert.equal(s.status().status, "ok");
  const one = s.change("A2\nB\n", "sharpen line A");
  const two = s.change("A2\nB2\n", "sharpen line B");
  const stale = s.status();
  assert.equal(stale.status, "stale");
  assert.equal(stale.detail, `the kit file changed since its base in ${two} sharpen line B, ${one} sharpen line A; run \`profile.mjs rebase style/x.md\``);
});

test("a clean rebase applies each kit commit in order and moves the base to the last", () => {
  const s = setup("A\n\nB\n\nC\n\nEnd\n", "A\n\nB\n\nC\n\nEnd\n\n## Personal rules\n- mine\n");
  pinOverride(PATH, s.opts);
  s.change("A2\n\nB\n\nC\n\nEnd\n", "one");
  s.change("A2\n\nB\n\nC2\n\nEnd\n", "two");
  const result = rebaseOverride(PATH, s.opts);
  assert.equal(result.status, "clean");
  assert.equal(result.applied.length, 2);
  assert.equal(s.override(), "A2\n\nB\n\nC2\n\nEnd\n\n## Personal rules\n- mine\n");
  assert.deepEqual(pins(s.dir)[PATH], { blob: blobHash("A2\n\nB\n\nC2\n\nEnd\n"), commit: git(s.repo, "rev-parse", "HEAD") });
  assert.equal(s.status().status, "ok");
  assert.equal(rebaseOverride(PATH, s.opts).status, "current");
});

test("a conflict stops the rebase with markers, blocks pin and rebase until fixed, and the rerun applies the commits left", () => {
  const s = setup("A\n\nB\n\nC\n", "A\n\nB mine\n\nC\n");
  pinOverride(PATH, s.opts);
  const clash = s.change("A\n\nB kit\n\nC\n", "reword B");
  s.change("A\n\nB kit\n\nC2\n", "reword C");
  const result = rebaseOverride(PATH, s.opts);
  assert.equal(result.status, "conflict");
  assert.equal(result.at, clash);
  assert.equal(result.remaining, 1);
  assert.match(s.override(), /^<<<<<<< override\nB mine\n=======\nB kit\n>>>>>>> kit@/m);
  assert.equal(s.status().status, "conflict");
  assert.throws(() => rebaseOverride(PATH, s.opts), /conflict markers/);
  assert.throws(() => pinOverride(PATH, s.opts), /conflict markers/);
  writeFileSync(join(s.dir, PATH), "A\n\nB mine and kit\n\nC\n");
  const rest = rebaseOverride(PATH, s.opts);
  assert.equal(rest.status, "clean");
  assert.equal(rest.applied.length, 1);
  assert.equal(s.override(), "A\n\nB mine and kit\n\nC2\n");
  assert.equal(s.status().status, "ok");
});

test("keep-old, use-upstream and fork resolve a conflict; fork copies the pre-rebase file to a name no kit file shadows", () => {
  const conflicted = () => {
    const s = setup("A\nB\n", "A\nB mine\n");
    pinOverride(PATH, s.opts);
    s.change("A\nB kit\n", "reword B");
    assert.equal(rebaseOverride(PATH, s.opts).status, "conflict");
    return s;
  };
  const old = conflicted();
  resolveRebase(PATH, "keep-old", undefined, old.opts);
  assert.equal(old.override(), "A\nB mine\n");
  assert.equal(old.status().status, "ok");
  assert.throws(() => resolveRebase(PATH, "keep-old", undefined, old.opts), /no rebase of style\/x\.md is in progress/);
  const up = conflicted();
  resolveRebase(PATH, "use-upstream", undefined, up.opts);
  assert.equal(up.override(), "A\nB kit\n");
  assert.equal(up.status().status, "ok");
  const fork = conflicted();
  assert.throws(() => resolveRebase(PATH, "fork", PATH, fork.opts), /a kit file shadows it/);
  const note = resolveRebase(PATH, "fork", "mine/x.md", fork.opts);
  assert.equal(readFileSync(join(fork.dir, "mine", "x.md"), "utf8"), "A\nB mine\n");
  assert.match(note, /no kit file shadows mine\/x\.md, so no skill reads it until one is pointed at it, and doctor never compares it/);
  assert.match(fork.override(), /^<<<<<<< /m);
  resolveRebase(PATH, "use-upstream", undefined, fork.opts);
  assert.equal(fork.override(), "A\nB kit\n");
});

test("outside a git checkout the pin keeps only the blob, doctor says the file changed, and rebase refuses", () => {
  const s = setup("A\n", "A\nmine\n");
  const copy = join(tempDir("tedy-kit-copy-"), "shared");
  cpSync(s.shared, copy, { recursive: true });
  const opts = { ...s.opts, shared: copy };
  pinOverride(PATH, opts);
  assert.deepEqual(pins(s.dir), { [PATH]: { blob: blobHash("A\n") } });
  writeFileSync(join(copy, PATH), "A2\n");
  const status = overrideStatus([PATH], opts)[0];
  assert.equal(status.status, "stale");
  assert.equal(status.detail, "the kit file changed since its base, and the plugin is no git checkout to say how; compare the two by hand, then run `profile.mjs pin style/x.md`");
  assert.throws(() => rebaseOverride(PATH, opts), /needs the plugin's git checkout/);
});

test("profile doctor lists each override's base without failing, and pin works on the installed kit", () => {
  const dir = tempDir("tedy-overlay-cli-");
  mkdirSync(join(dir, "style"));
  writeFileSync(join(dir, "style", "pr-comment.md"), "mine\n");
  const env = { ...process.env, TEDY_PROFILE_DIR: dir, TEDY_CLAUDE_VERSION: "2.1.400" };
  const doctor = () => spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], { encoding: "utf8", env });
  assert.match(doctor().stdout, /^warn override style\/pr-comment\.md: no base recorded; run `profile\.mjs pin style\/pr-comment\.md` after checking it$/m);
  const pin = spawnSync(process.execPath, [PROFILE_SCRIPT, "pin", "style/pr-comment.md"], { encoding: "utf8", env });
  assert.equal(pin.status, 0, pin.stderr);
  assert.match(pin.stdout, /^pinned style\/pr-comment\.md to the kit file /m);
  assert.ok(existsSync(join(dir, "overrides.json")));
  assert.match(doctor().stdout, /^ok override style\/pr-comment\.md: unchanged since its base/m);
  const refused = spawnSync(process.execPath, [PROFILE_SCRIPT, "rebase", "style/none.md"], { encoding: "utf8", env });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /style\/none\.md is not an override/);
});

test("a checkout older than the shared base says to update the plugin, and neither pin nor rebase moves the base back", () => {
  const s = setup("A\n", "A\nmine\n");
  const old = git(s.repo, "rev-parse", "HEAD");
  s.change("A2\n", "newer sample");
  pinOverride(PATH, s.opts);
  const pinned = pins(s.dir);
  git(s.repo, "checkout", "-q", old);
  const status = s.status();
  assert.equal(status.status, "stale");
  assert.match(status.detail, /which this plugin checkout does not hold; update the plugin here before a rebase or a pin/);
  assert.throws(() => pinOverride(PATH, s.opts), /update the plugin here/);
  assert.throws(() => rebaseOverride(PATH, s.opts), /update the plugin here/);
  assert.deepEqual(pins(s.dir), pinned);
});

test("a Markdown heading underline is not a conflict marker", () => {
  const s = setup("A\n", "Title\n=======\n\nA\n");
  assert.equal(pinOverride(PATH, s.opts).rel, PATH);
  assert.equal(s.status().status, "ok");
});

test("the conflict report names the commit, the commits left and the four resolutions with their commands", () => {
  const text = rebaseReport({ status: "conflict", rel: PATH, file: "/p/style/x.md", at: "abc1234", subject: "reword B", applied: ["0000001 one"], remaining: 2 });
  assert.match(text, /^conflict: style\/x\.md at kit abc1234 reword B, after 0000001 one applied cleanly; 2 more kit commits after it$/m);
  for (const line of ["- keep-old: profile.mjs rebase style/x.md keep-old", "- use-upstream: profile.mjs rebase style/x.md use-upstream", "- edit-overlay: edit /p/style/x.md, remove the markers, then run profile.mjs rebase style/x.md again", "- fork: profile.mjs rebase style/x.md fork <new-path>"]) assert.ok(text.includes(line), line);
  assert.equal(rebaseReport({ status: "clean", rel: PATH, applied: ["abc1234 one"] }), "clean: applied 1 kit commit to style/x.md: abc1234 one");
});
