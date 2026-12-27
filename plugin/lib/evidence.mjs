import { createHash } from "node:crypto";
import { existsSync, readSync, closeSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { SECRET_SHAPE, redactCited } from "./secret-redact.mjs";
import { appRunStatus, clearAppRun, commitWithoutBranch, failedAppRun, recordAppRun } from "./app-run-record.mjs";
import { canonicalSha256 } from "./canonical-json.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { openRegularFileReadOnly } from "./hook-io.mjs";
import { chatLanguage, fill, labels } from "./labels.mjs";
import { pngPixelHash } from "./png-pixels.mjs";
import { TRUST_STATES, isIsoCalendarDate, isValidDiffHash, normalizeTrustRecord, summarizeTrustGraph } from "./trust-state.mjs";

export { TRUST_STATES, normalizeTrustRecord, summarizeTrustGraph };

const MEDIA_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".webm": "video/webm", ".mp4": "video/mp4", ".txt": "text/plain", ".log": "text/plain", ".json": "text/plain" };
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_BYTES = 20 * 1024;
const TEXT_ENDINGS = Object.keys(MEDIA_TYPES).filter((ending) => MEDIA_TYPES[ending] === "text/plain").join(", ");
const NARROW_PX = 520;
const STATUSES = ["seen", "fail", "not-run", "error"];
export const VERDICT_EXIT_CODES = Object.freeze({ pass: 0, seen: 0, fail: 1, "not-run": 3, error: 4 });
const DEFAULT_VERDICT_PREFIXES = [
  "evidence:",
  "verified-eval:",
  "kit-audit:",
  "TEDY-CHECK:",
  "VERDICT:",
  "PASS",
  "FAIL",
  "ERROR",
  "NOT_RUN",
  "NOT RUN",
];

const ANSI_ESCAPE_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const VERDICT_BOUNDARY_RE = /[\s:(\[–—-]/;

function matchesVerdictPrefix(segment, lowerPrefixes) {
  const cleaned = segment.replace(ANSI_ESCAPE_RE, "").replace(/\p{Cf}/gu, "").trimStart().toLowerCase();
  if (!cleaned) return false;
  return lowerPrefixes.some((prefix) => {
    if (!cleaned.startsWith(prefix)) return false;
    if (prefix.endsWith(":")) return true;
    const next = cleaned[prefix.length];
    return next === undefined || VERDICT_BOUNDARY_RE.test(next);
  });
}

export function defangUntrustedOutput(text, prefixes = DEFAULT_VERDICT_PREFIXES) {
  const raw = String(text ?? "");
  if (!raw) return "";
  const lowerPrefixes = prefixes.map((p) => String(p).toLowerCase());
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const segments = line.split("\r");
      const hits = segments.some((seg) => matchesVerdictPrefix(seg, lowerPrefixes));
      return hits ? `| ${line}` : line;
    })
    .join("\n");
}

export function resolveFourStateVerdict(statuses) {
  const listStatuses = Array.isArray(statuses) ? statuses : [];
  if (!listStatuses.length) return { status: "not-run", exitCode: VERDICT_EXIT_CODES["not-run"] };
  let hasFail = false;
  let hasNotRun = false;
  for (const raw of listStatuses) {
    const st = String(raw ?? "").toLowerCase();
    if (st === "error") return { status: "error", exitCode: VERDICT_EXIT_CODES.error };
    if (st === "fail") hasFail = true;
    else if (st === "not-run" || st === "not_run") hasNotRun = true;
    else if (st !== "seen" && st !== "pass") return { status: "error", exitCode: VERDICT_EXIT_CODES.error };
  }
  if (hasFail) return { status: "fail", exitCode: VERDICT_EXIT_CODES.fail };
  if (hasNotRun) return { status: "not-run", exitCode: VERDICT_EXIT_CODES["not-run"] };
  return { status: "pass", exitCode: VERDICT_EXIT_CODES.pass };
}
const TOP_KEYS = ["title", "lang", "facts", "setup", "items", "trust"];
const FACT_KEYS = ["name", "value", "url"];
const PLATFORMS = { ios: "iOS", android: "Android" };
const ITEM_KEYS = ["title", "where", "link", "steps", "expected", "status", "seen", "derived", "reason", "media", "trust", ...Object.keys(PLATFORMS)];
const TRUST_KEYS = ["id", "state", "reviewed_by", "reviewed_on", "review_evidence", "reviewed_diff_hash", "depends_on"];
const MEDIA_KEYS = ["file", "caption", "marks"];
const MARK_KEYS = ["x", "y", "width", "height", "label"];
const MARK_SLACK_PX = 1;
const isContactSheet = (file) => /\.contact-sheet\.png$/i.test(String(file ?? ""));
const TOKEN_SHAPE = new RegExp(SECRET_SHAPE.source);
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const CHAIN_ADDRESS = /\b0x[0-9a-fA-F]{40}\b/g;
const LONG_HEX = /[0-9a-fA-F]{32,}/;
const HEX_RUN = /(?<![\w-])(?:0x)?[0-9a-fA-F]{32,}(?![\w-])/g;
const BASE64_RUN = /(?:(?<=["'`=:]\s{0,3})|(?<![\w+/=-])(?=[A-Za-z0-9+/]{43}=(?![\w+/=-]))|(?<=^[ \t]{0,8})(?=[A-Za-z0-9+/]{32,}={0,2}[ \t]*$))(?=[\w+/]*\d)(?=[\w+/]*[a-z])(?=[\w+/]*[A-Z])[A-Za-z0-9+/]{32,}={0,2}(?![\w+/=-])/gm;
const CODE_RUN = /(?<![\w-])(?=[\w-]*\d)(?:(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}|[A-Za-z0-9]{32,})(?![\w-])/g;

const filled = (value) => typeof value === "string" && value.trim() !== "";
const list = (value) => (Array.isArray(value) ? value : []);
const secretShaped = (text) => PRIVATE_KEY.test(text) || [TOKEN_SHAPE, LONG_HEX].some((shape) => shape.test(text.replace(CHAIN_ADDRESS, "")));

function mediaPath(dir, file) {
  if (!filled(file) || isAbsolute(file)) return null;
  const path = resolve(dir, file);
  const holds = (folder, target) => {
    const way = relative(folder, target);
    return way !== "" && way !== ".." && !way.startsWith(`..${sep}`);
  };
  return holds(dir, path) && (!existsSync(path) || holds(realpathSync(dir), realpathSync(path))) ? path : null;
}

const isKind = (kind) => (file) => MEDIA_TYPES[extname(String(file ?? "")).toLowerCase()]?.startsWith(`${kind}/`) === true;
const isVideo = isKind("video");
const isText = isKind("text");
const madeOfWords = (run) => /[G-Z]/.test(run) && (run.match(/[A-Z]?[a-z]{4,}/g) ?? []).join("").length > run.length * 0.6;
const isPath = (run) => {
  const parts = run.split("/").filter(Boolean);
  return parts.length > 2 && parts.filter((part) => /^(?:\d+|[A-Za-z]?[a-z]{2,}(?:[A-Z][a-z]+)*\d*|[A-Z]{3,}\d*)$/.test(part)).length > parts.length / 2;
};
const publicRun = (run) => /^0x[0-9a-f]{40}$/i.test(run) || madeOfWords(run) || isPath(run);
const ends = (run) => (publicRun(run) ? run : `${run.slice(0, /^0x/i.test(run) ? 6 : 4)}…${run.slice(-4)}`);
const withoutSecrets = (text) => redactCited(text.replace(HEX_RUN, ends)).replace(BASE64_RUN, ends).replace(CODE_RUN, ends);

function plainText(path) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)).replace(ANSI_ESCAPE_RE, "");
  } catch (error) {
    if (error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
    return "\0";
  }
}

function textFileProblem(path, file) {
  const bytes = statSync(path).size;
  if (bytes > MAX_TEXT_BYTES) return `${file} is ${Math.ceil(bytes / 1024)} KB, above the ${MAX_TEXT_BYTES / 1024} KB limit of a text file; keep the lines that matter`;
  const text = plainText(path);
  if (text.includes("\0")) return `${file} is not plain UTF-8 text`;
  return text.trim() ? null : `${file} holds no text`;
}

function videosIn(dir, depth = 0) {
  if (depth > 3 || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return videosIn(path, depth + 1);
    return entry.isFile() && isVideo(entry.name) ? [path] : [];
  });
}

export function specLines(dir) {
  const spec = resolve(dir, "spec.md");
  if (!existsSync(spec)) return null;
  const ids = [...new Set([...readFileSync(spec, "utf8").matchAll(/^[\s>#|*`-]*(?:\d+[.)]\s*)?[*`]*(S\d+)\b/gm)].map((match) => match[1]))];
  const checks = existsSync(resolve(dir, "checks.md")) ? readFileSync(resolve(dir, "checks.md"), "utf8") : "";
  return { ids, missing: ids.filter((id) => !new RegExp(`\\b${id}\\b`).test(checks)) };
}

export function computeEvidenceId(manifest, dir = null) {
  const media = {};
  if (dir) {
    for (const item of list(manifest?.items)) {
      for (const entry of list(item?.media)) {
        const path = mediaPath(dir, entry?.file);
        if (path && existsSync(path) && statSync(path).isFile()) {
          media[entry.file] = createHash("sha256").update(readFileSync(path)).digest("hex");
        }
      }
    }
  }
  const payload = Object.keys(media).length ? { manifest, media } : manifest;
  return `ev_${canonicalSha256(payload, 24)}`;
}

export function attachVideos(manifest, dir) {
  let attached = 0;
  for (const item of list(manifest?.items)) {
    if (!Array.isArray(item?.media)) continue;
    const listed = new Set(item.media.map((entry) => entry?.file));
    item.media = item.media.flatMap((entry) => {
      const base = /^(.*)\.contact-sheet\.png$/i.exec(filled(entry?.file) ? entry.file : "")?.[1];
      const video = base && [".webm", ".mp4"].map((ext) => `${base}${ext}`).find((name) => !listed.has(name) && mediaPath(dir, name) && existsSync(mediaPath(dir, name)));
      if (!video) return [entry];
      attached += 1;
      listed.add(video);
      return [entry, { file: video, ...(filled(entry.caption) ? { caption: entry.caption } : {}) }];
    });
  }
  return attached;
}

function screenshotHash(path) {
  let handle;
  try {
    handle = openRegularFileReadOnly(path);
    if (handle.stat.size > MAX_MEDIA_BYTES) return null;
    return pngPixelHash(readFileSync(handle.fd));
  } catch (error) {
    if (!error.code) throw error;
    return null;
  } finally {
    if (handle) closeSync(handle.fd);
  }
}

function appearanceProblems(items, dir, platform, hashes) {
  const found = [];
  const pairs = new Map();
  const label = PLATFORMS[platform];
  for (const item of items) {
    const mode = item[platform];
    if (mode === undefined) continue;
    if (!["light", "dark"].includes(mode)) {
      found.push(`${label} appearance must be light or dark`);
      continue;
    }
    if (!filled(item.where)) {
      found.push(`an ${label} checkpoint needs a device and flow in where`);
      continue;
    }
    const pair = pairs.get(item.where) ?? new Map();
    pairs.set(item.where, pair);
    if (pair.has(mode)) found.push(`${label} checkpoint ${item.where}: duplicate ${mode}`);
    const shots = new Set();
    pair.set(mode, shots);
    if (item.status === "not-run" || item.status === "error") continue;
    let hasPng = false;
    for (const media of item.media) {
      if (!/\.png$/i.test(media.file) || isContactSheet(media.file)) continue;
      hasPng = true;
      const path = mediaPath(dir, media.file);
      if (!hashes.has(path)) hashes.set(path, screenshotHash(path));
      const hash = hashes.get(path);
      if (hash) shots.add(hash);
      else found.push(`${label} checkpoint ${item.where}: needs a PNG for ${mode}, invalid or oversized image: ${media.file}`);
    }
    if (!hasPng) found.push(`${label} checkpoint ${item.where}: needs a PNG for ${mode}`);
  }
  if (!pairs.size) found.push(`at least one ${label} checkpoint is required`);
  for (const [where, pair] of pairs) {
    for (const mode of ["light", "dark"]) {
      if (!pair.has(mode)) found.push(`${label} checkpoint ${where}: missing ${mode}`);
    }
    if ([...(pair.get("light") ?? [])].some(hash => pair.get("dark")?.has(hash))) {
      found.push(`${label} checkpoint ${where}: same screenshot for light and dark`);
    }
  }
  return found;
}

export function evaluateManifestTrust(manifest) {
  const records = [];
  list(manifest?.items).forEach((item, index) => {
    const fallbackId = `item-${index + 1}`;
    const defaultState = item?.status === "seen" || item?.status === "fail" ? "agent-reviewed" : "unreviewed";
    if (item?.trust && typeof item.trust === "object" && !Array.isArray(item.trust)) {
      records.push({ id: fallbackId, ...item.trust });
    } else {
      records.push({ id: fallbackId, state: defaultState });
    }
  });
  for (const [index, entry] of list(manifest?.trust).entries()) {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      records.push({ id: `trust-${index + 1}`, ...entry });
    }
  }
  return summarizeTrustGraph(records);
}

export function problems(manifest, dir, maxBytes = MAX_MEDIA_BYTES, required = {}) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) return ["the manifest is not a JSON object"];
  const found = [];
  const unknown = (value, allowed, at) => {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) found.push(`${at}: unknown key "${key}"`);
  };
  const text = (value, at, required = true) => {
    if (value === undefined && !required) return;
    if (!filled(value)) found.push(`${at}: text is missing`);
    else if (secretShaped(value)) found.push(`${at}: holds text shaped like a secret (a token, a key or 32 or more hex characters); remove it or shorten it`);
  };
  const url = (value, at) => {
    if (value === undefined) return;
    const parsed = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
    if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) found.push(`${at}: must be an https URL without a user or password`);
    else if (secretShaped(value)) found.push(`${at}: holds text shaped like a secret`);
  };
  unknown(manifest, TOP_KEYS, "manifest");
  text(manifest.title, "title");
  if (manifest.lang !== undefined && !filled(manifest.lang)) found.push("lang: text is missing");
  const rows = (value, at, shape = "object") => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      found.push(`${at}: must be a list`);
      return [];
    }
    return [...value.entries()].filter(([index, row]) => {
      const fits = shape === "text" || (row !== null && typeof row === "object" && !Array.isArray(row));
      if (!fits) found.push(`${at}[${index}]: must be an object`);
      return fits;
    });
  };
  for (const [at, fact] of rows(manifest.facts, "facts")) {
    unknown(fact, FACT_KEYS, `facts[${at}]`);
    text(fact.name, `facts[${at}].name`);
    text(fact.value, `facts[${at}].value`);
    url(fact.url, `facts[${at}].url`);
  }
  for (const [at, step] of rows(manifest.setup, "setup", "text")) text(step, `setup[${at}]`);
  const validateTrustObject = (trustObj, at) => {
    if (trustObj === null || typeof trustObj !== "object" || Array.isArray(trustObj)) {
      found.push(`${at}: must be an object`);
      return;
    }
    unknown(trustObj, TRUST_KEYS, at);
    text(trustObj.id, `${at}.id`, false);
    text(trustObj.reviewed_by, `${at}.reviewed_by`, false);
    text(trustObj.review_evidence, `${at}.review_evidence`, false);
    if (trustObj.reviewed_on !== undefined) {
      if (typeof trustObj.reviewed_on !== "string" || !trustObj.reviewed_on.trim()) {
        found.push(`${at}.reviewed_on: must be a YYYY-MM-DD calendar date`);
      } else if (secretShaped(trustObj.reviewed_on)) {
        found.push(`${at}.reviewed_on: holds text shaped like a secret`);
      } else if (!isIsoCalendarDate(trustObj.reviewed_on)) {
        found.push(`${at}.reviewed_on: must be a valid YYYY-MM-DD calendar date`);
      }
    }
    if (trustObj.reviewed_diff_hash !== undefined) {
      if (typeof trustObj.reviewed_diff_hash !== "string" || !trustObj.reviewed_diff_hash.trim()) {
        found.push(`${at}.reviewed_diff_hash: must be a 7-64 character hex digest`);
      } else if (!isValidDiffHash(trustObj.reviewed_diff_hash)) {
        found.push(
          secretShaped(trustObj.reviewed_diff_hash)
            ? `${at}.reviewed_diff_hash: holds text shaped like a secret`
            : `${at}.reviewed_diff_hash: must be a 7-64 character hex digest`,
        );
      }
    }
    if (trustObj.depends_on !== undefined) {
      for (const [depIdx, depVal] of rows(trustObj.depends_on, `${at}.depends_on`, "text")) {
        text(depVal, `${at}.depends_on[${depIdx}]`);
      }
    }
    const rawState = typeof trustObj.state === "string" ? trustObj.state.trim().toLowerCase() : "";
    if (!TRUST_STATES.includes(rawState)) {
      found.push(`${at}.state: must be one of ${TRUST_STATES.join(", ")}`);
      return;
    }
    const norm = normalizeTrustRecord(trustObj);
    if (norm.demoted && norm.downgradeReason === "agent-cannot-self-certify-reviewed") {
      found.push(`${at}: "reviewed" cannot be certified by agent/bot "${trustObj.reviewed_by}"; use "agent-reviewed" or a human reviewer`);
    } else if (norm.demoted) {
      const reasons = [
        ...norm.missingFields.map((fieldName) => `missing ${fieldName}`),
        ...norm.invalidFields.map((fieldName) => `invalid ${fieldName}`),
      ].join(", ");
      found.push(`${at}: "reviewed" demoted to "unreviewed" (${reasons})`);
    }
  };
  for (const [at, trustEntry] of rows(manifest.trust, "trust")) {
    validateTrustObject(trustEntry, `trust[${at}]`);
  }
  if (!list(manifest.items).length) found.push("items: at least one item is needed");
  let bytes = 0;
  for (const [at, item] of rows(manifest.items, "items")) {
    const here = `items[${at}]`;
    unknown(item, ITEM_KEYS, here);
    if (item.ios !== undefined && item.android !== undefined) found.push(`${here}: one item cannot cover both ios and android`);
    text(item.title, `${here}.title`);
    text(item.where, `${here}.where`, false);
    url(item.link, `${here}.link`);
    text(item.expected, `${here}.expected`);
    if (item.trust !== undefined) validateTrustObject(item.trust, `${here}.trust`);
    for (const [step, value] of rows(item.steps, `${here}.steps`, "text")) text(value, `${here}.steps[${step}]`);
    if (!STATUSES.includes(item.status)) found.push(`${here}.status: must be "seen", "fail", "not-run" or "error"`);
    if (item.status === "seen" || item.status === "fail") {
      text(item.seen, `${here}.seen`);
      if (!list(item.steps).length) found.push(`${here}.steps: an item marked "${item.status}" needs the steps that led to what its media shows, in order`);
      if (!list(item.media).length) found.push(`${here}.media: an item marked "${item.status}" needs at least one screenshot, video or text file (${TEXT_ENDINGS}: a request, a response, a console line, an exit code)`);
      for (const key of ["derived", "reason"]) if (item[key] !== undefined) found.push(`${here}.${key}: belongs to a "not-run" or "error" item`);
    }
    if (item.status === "not-run" || item.status === "error") {
      text(item.reason, `${here}.reason`);
      text(item.derived, `${here}.derived`, false);
      if (item.seen !== undefined) {
        found.push(
          item.status === "not-run"
            ? `${here}.seen: an item that was not run has nothing seen; write what the code suggests in "derived"`
            : `${here}.seen: an item marked "error" has nothing seen; write what the code suggests in "derived"`,
        );
      }
    }
    for (const [index, media] of rows(item.media, `${here}.media`)) {
      const where = `${here}.media[${index}]`;
      unknown(media, MEDIA_KEYS, where);
      text(media.caption, `${where}.caption`, false);
      if (isVideo(media.file) && !filled(media.caption)) found.push(`${where}.caption: a video needs a caption that says what to watch for and at which second`);
      if (isText(media.file) && !filled(media.caption)) found.push(`${where}.caption: a text file needs a caption that says which line to read and what it shows`);
      const path = mediaPath(dir, media.file);
      if (!path) found.push(`${where}.file: must be a relative path inside the manifest's folder, and no link to a file elsewhere`);
      else if (!MEDIA_TYPES[extname(path).toLowerCase()]) found.push(`${where}.file: must end in ${Object.keys(MEDIA_TYPES).join(", ")}`);
      else if (!existsSync(path) || !statSync(path).isFile()) found.push(`${where}.file: ${media.file} does not exist`);
      else {
        bytes += statSync(path).size;
        const unfit = isText(path) && textFileProblem(path, media.file);
        if (unfit) found.push(`${where}.file: ${unfit}`);
        if (media.marks === undefined) continue;
        if (item.status !== "fail") found.push(`${where}.marks: a mark points at what is wrong, so only a "fail" item carries one`);
        const size = isContactSheet(path) ? null : pngSize(path);
        if (!size) found.push(`${where}.marks: a mark goes on a PNG screenshot of the page, never on a video, a contact sheet or another file type`);
        for (const [mark, value] of rows(media.marks, `${where}.marks`)) {
          const spot = `${where}.marks[${mark}]`;
          unknown(value, MARK_KEYS, spot);
          text(value.label, `${spot}.label`);
          const { x, y, width, height } = value;
          if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0) found.push(`${spot}: x, y, width and height are numbers of pixels in the screenshot, from its top left corner`);
          else if (size && (x + width > size.width + MARK_SLACK_PX || y + height > size.height + MARK_SLACK_PX)) found.push(`${spot}: reaches outside the screenshot (${size.width}×${size.height} px); take the box and the screenshot at the same scroll position, and cut the box to the part that shows`);
        }
      }
    }
  }
  if (bytes > maxBytes) found.push(`media: ${(bytes / 1024 / 1024).toFixed(1)} MB in total, above the ${(maxBytes / 1024 / 1024).toFixed(0)} MB limit; cut a video or drop a file`);
  const cited = new Set(list(manifest.items).flatMap((item) => list(item?.media).map((media) => mediaPath(dir, media?.file))));
  for (const video of videosIn(dir)) if (!cited.has(video)) found.push(`${relative(dir, video)}: a video no item cites; put it in the media of the check it proves with a caption, or delete it`);
  const spec = specLines(dir);
  if (spec && spec.ids.length === 0) found.push("spec.md: holds no numbered line (S1, S2, …), so nothing can be checked against checks.md");
  for (const id of spec?.missing ?? []) found.push(`spec.md: ${id} is not in checks.md; add it beside the check that covers it, under Unclear, or under Not checked with the reason`);
  const trustAudit = evaluateManifestTrust(manifest);
  for (const dupId of trustAudit.duplicateIds) found.push(`trust: duplicate id "${dupId}"`);
  if (!found.length) {
    const hashes = new Map();
    for (const platform of Object.keys(PLATFORMS)) {
      if (required[platform] || manifest.items.some(item => item[platform] !== undefined)) {
        found.push(...appearanceProblems(manifest.items, dir, platform, hashes));
      }
    }
  }
  return found;
}

function pngSize(path) {
  const header = Buffer.alloc(24);
  let handle;
  try {
    ({ fd: handle } = openRegularFileReadOnly(path));
    readSync(handle, header, 0, 24, 0);
  } catch {
    return null;
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
  return header.toString("latin1", 1, 4) === "PNG" ? { width: header.readUInt32BE(16), height: header.readUInt32BE(20) } : null;
}

const MAX_SHOT_PX = 520;
const EDGE_PX = 40;
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
const inline = (value) => escape(value).replace(/`([^`]+)`/g, "<code>$1</code>");

const STYLE = `body{font:15px/1.55 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#111}
code{background:#f3f4f6;padding:1px 4px;border-radius:4px;font-size:13px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin:12px 0}
.facts div{border:1px solid #e5e7eb;border-radius:8px;padding:8px 12px}.facts b{display:block;font-size:12px;color:#6b7280;font-weight:600}
.sum{width:100%;border-collapse:collapse;margin:8px 0 20px}.sum td,.sum th{border-top:1px solid #eee;padding:6px 8px;text-align:left;vertical-align:top}
.card{border:1px solid #e5e7eb;border-left:4px solid #16a34a;border-radius:10px;padding:14px 18px;margin:16px 0}
.card.not-run{border-left-color:#d97706}.card.fail{border-left-color:#dc2626}.card.error{border-left-color:#7c3aed}
.card header{display:flex;gap:12px;align-items:baseline;justify-content:space-between}
h3{margin:0 0 4px}h4{margin:10px 0 2px;font-size:13px;color:#4b5563}.where{margin:0 0 4px;color:#4b5563;font-size:13px}
.chip{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}
.chip.seen{background:#dcfce7;color:#166534}.chip.not-run{background:#fef3c7;color:#92400e}.chip.fail{background:#fee2e2;color:#991b1b}.chip.error{background:#ede9fe;color:#5b21b6}
.chip.trust-settled{background:#e0f2fe;color:#075985}.chip.trust-unsettled{background:#ffedd5;color:#9a3412}
.card table{border-collapse:collapse;width:100%;margin:8px 0}.card th{width:130px;text-align:left;vertical-align:top;color:#4b5563;font-weight:600}
.card td,.card th{border-top:1px solid #f0f0f0;padding:6px 8px}
.media{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}
figure{margin:10px 0;flex:1 1 100%}figure.narrow{flex:0 1 240px}
img,video{max-width:100%;max-height:520px;border:1px solid #d1d5db;border-radius:6px}
video{background:#000}
img{object-fit:contain;cursor:zoom-in}
label.marked{display:block;position:relative;max-width:var(--fit);line-height:0}
label.marked img{display:block;box-sizing:border-box;width:100%;max-height:none}
input:checked+label.marked{max-width:var(--full)}
.mark{position:absolute;box-sizing:content-box;margin:-5px;padding:3px;border:2px solid #dc2626;border-radius:5px;box-shadow:0 0 0 1px #fff}
.mark b,.note b{min-width:18px;height:18px;border-radius:9px;background:#dc2626;color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center}
.mark b{position:absolute;left:100%;bottom:100%;margin:0 0 -4px -4px;box-shadow:0 0 0 1px #fff}
.mark.low b{bottom:auto;top:100%;margin:-4px 0 0 -4px}.mark.edge b{left:auto;right:100%;margin-left:0;margin-right:-4px}
.note{display:block;color:#991b1b;font-weight:600}.note b{display:inline-block;margin-right:6px}
figure.narrow:has(input:checked){flex-basis:100%}
input:checked+label img{max-height:none;cursor:zoom-out}
pre{margin:0;max-height:520px;overflow:auto;padding:10px 12px;border:1px solid #d1d5db;border-radius:6px;background:#f9fafb;font-size:12.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
figcaption{font-size:13px;color:#374151}.meta{display:block;color:#6b7280}
@media print{.card{break-inside:avoid}pre{max-height:none}a{color:inherit}}`;

export function render(manifest, dir, lang) {
  const text = labels(lang);
  const trustSummary = evaluateManifestTrust(manifest);
  const items = manifest.items.map((item, at) => ({ ...item, number: at + 1, trustRecord: trustSummary.records[at] }));
  const ran = items.filter((item) => item.status === "seen");
  const failed = items.filter((item) => item.status === "fail");
  const errored = items.filter((item) => item.status === "error");
  const notRun = items.filter((item) => item.status === "not-run");
  const CHIPS = { seen: "report.ran", fail: "report.failed", "not-run": "report.notRun", error: "report.errored" };
  const chip = (item) => `<span class="chip ${item.status}">${escape(text[CHIPS[item.status]])}</span>`;
  const trustChip = (item) => {
    const rec = item.trustRecord;
    if (!rec) return "";
    const cls = rec.effectiveSettled ? "trust-settled" : "trust-unsettled";
    const suffix = rec.trustingOn.length ? ` (trusting: ${rec.trustingOn.join(", ")})` : "";
    return `<span class="chip ${cls}">${escape(rec.effectiveState + suffix)}</span>`;
  };
  const figure = (item, media, at) => {
    const path = mediaPath(dir, media.file);
    const type = MEDIA_TYPES[extname(path).toLowerCase()];
    const stat = statSync(path);
    const size = type === "image/png" ? pngSize(path) : null;
    const source = type === "text/plain" ? null : `data:${type};base64,${readFileSync(path).toString("base64")}`;
    const raw = source ? "" : plainText(path);
    const printed = withoutSecrets(raw);
    const captured = fill(text["report.captured"], { at: new Date(stat.mtimeMs).toLocaleString(text["doc.locale"], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) });
    const meta = [captured, size && `${size.width}×${size.height} px`, `${Math.max(1, Math.round(stat.size / 1024))} KB`, type.startsWith("image/") && text["report.zoom"], printed !== raw && text["report.hidden"]].filter(Boolean).join(" · ");
    const caption = [(item.status === "not-run" || item.status === "error") && text["report.context"], media.caption].filter(Boolean).map(inline).join(" · ");
    const id = `m${item.number}-${at + 1}`;
    const percent = (part, whole) => `${Number(((part / whole) * 100).toFixed(2))}%`;
    const marks = size
      ? list(media.marks).map((mark, number) => `<span class="mark${mark.y < EDGE_PX ? " low" : ""}${mark.x + mark.width > size.width - EDGE_PX ? " edge" : ""}" style="left:${percent(mark.x, size.width)};top:${percent(mark.y, size.height)};width:${percent(mark.width, size.width)};height:${percent(mark.height, size.height)}"><b>${number + 1}</b></span>`)
      : [];
    const notes = marks.map((_, number) => `<span class="note"><b>${number + 1}</b>${inline(media.marks[number].label)}</span>`).join("");
    const fit = marks.length ? ` class="marked" style="--fit:${Math.round(Math.min(size.width, (MAX_SHOT_PX * size.width) / size.height))}px;--full:${size.width}px"` : "";
    const body = !source ? `<pre>\n${escape(printed)}</pre>` : type.startsWith("video/") ? `<video controls preload="metadata" src="${source}"></video>` : `<input type="checkbox" id="${id}" hidden><label for="${id}"${fit}><img src="${source}" alt="${escape(media.caption ?? "")}">${marks.join("")}</label>`;
    return `<figure class="${size && size.width <= NARROW_PX ? "narrow" : "wide"}">${body}<figcaption>${notes}${caption}<span class="meta">${escape(meta)}</span></figcaption></figure>`;
  };
  const appearance = item => {
    const key = Object.keys(PLATFORMS).find(platform => item[platform] !== undefined);
    return key ? `${PLATFORMS[key]} · ${escape(item[key])} · ` : "";
  };
  const card = (item) => `
<section class="card ${item.status}" id="item-${item.number}">
  <header><h3>${item.number}. ${appearance(item)}${inline(item.title)}</h3><span>${chip(item)} ${trustChip(item)}</span></header>
  ${item.where || item.link ? `<p class="where">${[item.where && `<code>${escape(item.where)}</code>`, item.link && `<a href="${escape(item.link)}">${escape(text["report.link"])}</a>`].filter(Boolean).join(" · ")}</p>` : ""}
  ${list(item.steps).length ? `<h4>${escape(text["report.steps"])}</h4><ol>${item.steps.map((step) => `<li>${inline(step)}</li>`).join("")}</ol>` : ""}
  <table>
    <tr><th>${escape(text["report.expected"])}</th><td>${inline(item.expected)}</td></tr>
    ${item.status !== "not-run" && item.status !== "error" ? `<tr><th>${escape(text["report.seen"])}</th><td>${inline(item.seen)}</td></tr>` : ""}
    ${(item.status === "not-run" || item.status === "error") && item.derived ? `<tr><th>${escape(text["report.derived"])}</th><td>${inline(item.derived)}</td></tr>` : ""}
    ${item.status === "not-run" || item.status === "error" ? `<tr><th>${escape(item.status === "error" ? text["report.errorReason"] : text["report.reason"])}</th><td>${inline(item.reason)}</td></tr>` : ""}
  </table>
  ${list(item.media).length ? `<div class="media">${item.media.map((media, at) => figure(item, media, at)).join("")}</div>` : ""}
</section>`;
  const row = (item) => `<tr><td>${item.number}</td><td><a href="#item-${item.number}">${inline(item.title)}</a></td><td>${item.where ? `<code>${escape(item.where)}</code>` : ""}</td><td>${chip(item)}</td><td>${list(item.media).length}</td></tr>`;
  const fact = ({ name, value, url }) => `<div><b>${escape(name)}</b>${url ? `<a href="${escape(url)}">${inline(value)}</a>` : inline(value)}</div>`;
  const result =
    fill(text["report.result"], { count: items.length, ran: ran.length, notRun: notRun.length }) +
    (failed.length ? fill(text["report.resultFailed"], { failed: failed.length }) : "") +
    (errored.length ? fill(text["report.resultErrored"], { errored: errored.length }) : "");
  return `<!doctype html><html lang="${escape(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(manifest.title)}</title>
<style>
${STYLE}
</style></head><body>
<h1>${inline(manifest.title)}</h1>
<div class="facts">${list(manifest.facts).map(fact).join("")}<div><b>${escape(text["report.resultName"])}</b>${escape(result)}</div><div><b>${escape(text["report.trustName"])}</b>${escape(trustSummary.summaryLine)}</div></div>
<table class="sum"><tr><th>#</th><th>${escape(text["report.item"])}</th><th>${escape(text["report.where"])}</th><th>${escape(text["report.status"])}</th><th>${escape(text["report.media"])}</th></tr>${items.map(row).join("")}</table>
${list(manifest.setup).length ? `<h2>${escape(text["report.setup"])}</h2><ol>${manifest.setup.map((step) => `<li>${inline(step)}</li>`).join("")}</ol>` : ""}
${errored.length ? `<h2>${escape(fill(text["report.groupErrored"], { count: errored.length }))}</h2>${errored.map(card).join("")}` : ""}
${failed.length ? `<h2>${escape(fill(text["report.groupFailed"], { count: failed.length }))}</h2>${failed.map(card).join("")}` : ""}
${ran.length ? `<h2>${escape(fill(text["report.groupRan"], { count: ran.length }))}</h2>${ran.map(card).join("")}` : ""}
${notRun.length ? `<h2>${escape(fill(text["report.groupNotRun"], { count: notRun.length }))}</h2><p>${escape(text["report.notRunNote"])}</p>${notRun.map(card).join("")}` : ""}
</body></html>
`;
}

const usage = "usage: evidence.mjs status --repo <worktree>\n       evidence.mjs build|check <manifest.json> [--ios] [--android] [--require-clean-trust] [--lang <code>] [--repo <worktree>]\n       evidence.mjs none --repo <worktree> --reason <text>\n";

function main(args) {
  const { positional, flags, unknownFlags } = parseFlags(args, { boolean: [...Object.keys(PLATFORMS), "require-clean-trust"], value: ["lang", "repo", "reason"] });
  if (unknownFlags.length) {
    process.stderr.write(`evidence: unknown or incomplete flag ${unknownFlags[0]}\n${usage}`);
    return 2;
  }
  const [command, file] = positional;
  if (command === "status" && positional.length === 1 && filled(flags.repo) && Object.keys(flags).length === 1) {
    const result = appRunStatus(flags.repo);
    process.stdout.write(JSON.stringify(result) + "\n");
    return result.status === "no-checkout" ? 1 : 0;
  }
  const noRecord = (repo) => {
    const sha = commitWithoutBranch(repo);
    if (sha) process.stdout.write(`evidence: no app-run record kept: ${repo} is at commit ${sha.slice(0, 8)} with no branch; the record of a branch that holds this commit is left as it is. A pull request needs the record of its own branch, made in a worktree that has it checked out\n`);
    else process.stderr.write(`evidence: no app-run record written: ${repo} is not a git checkout on a branch\n`);
    return sha ? 0 : 1;
  };
  if (command === "none" && filled(flags.repo) && filled(flags.reason)) {
    if (secretShaped(flags.reason)) {
      process.stderr.write("evidence: refused, the reason holds text shaped like a secret\n");
      return 1;
    }
    const last = failedAppRun(flags.repo);
    if (last) {
      process.stderr.write(`evidence: refused, the last app run of ${last.branch} had a failed check (${last.report}): fix it and run again, or open the pull request and let the user decide\n`);
      return 1;
    }
    const key = recordAppRun(flags.repo, { outcome: "none", reason: flags.reason.trim() });
    if (!key) return noRecord(flags.repo);
    process.stdout.write(`evidence: recorded for ${key.branch}@${key.sha.slice(0, 8)}: app not run, ${flags.reason.trim()}\n`);
    return 0;
  }
  if (!["build", "check"].includes(command) || !file || (flags.repo !== undefined && !filled(flags.repo))) {
    process.stderr.write(usage);
    return 2;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    process.stderr.write(`evidence: cannot read ${file}: ${error.message}\n`);
    return 1;
  }
  const path = resolve(file);
  const attached = attachVideos(manifest, dirname(path));
  const found = problems(manifest, dirname(path), MAX_MEDIA_BYTES, flags);
  if (found.length) {
    process.stderr.write(`evidence: refused, ${found.length} problem(s) in ${file}:\n${found.map((line) => `- ${line}`).join("\n")}\n`);
    return 1;
  }
  const ran = manifest.items.filter((item) => item.status === "seen").length;
  const failed = manifest.items.filter((item) => item.status === "fail").length;
  const errored = manifest.items.filter((item) => item.status === "error").length;
  const notRun = manifest.items.length - ran - failed - errored;
  const videos = manifest.items.filter((item) => (item.media ?? []).some((entry) => isVideo(entry.file))).length;
  const spec = specLines(dirname(path));
  const trust = evaluateManifestTrust(manifest);
  if (flags["require-clean-trust"] && trust.verdict !== "clean") {
    process.stderr.write(`evidence: refused, trust state is ${trust.summaryLine}\n`);
    return 1;
  }
  const counts = `${manifest.items.length} item(s), ${ran} seen, ${notRun} not run${failed ? `, ${failed} failed` : ""}${errored ? `, ${errored} errored` : ""}, ${videos} with video${attached ? ` (${attached} attached to its contact sheet)` : ""}${spec ? `, ${spec.ids.length} of ${spec.ids.length} spec lines in checks.md` : ""}`;
  if (command === "check") {
    process.stdout.write(`evidence: ok, ${counts}\nevidence: trust ${trust.summaryLine}\n`);
    return 0;
  }
  const html = render(manifest, dirname(path), flags.lang ?? manifest.lang ?? chatLanguage());
  const out = `${path.replace(/\.json$/, "")}.html`;
  writeFileSync(out, html);
  process.stdout.write(`evidence: wrote ${out} (${Math.round(html.length / 1024)} KB), ${counts}\nevidence: trust ${trust.summaryLine}\n`);
  if (command !== "build" || flags.repo === undefined) return 0;
  const last = failedAppRun(flags.repo);
  if (!failed && (errored || (last && !ran))) {
    const cleared = last ? null : clearAppRun(flags.repo);
    const kept = last ? `; the failed run of ${last.branch} stays recorded` : "";
    process.stdout.write(`evidence: no app-run record written: ${errored ? `${errored} item(s) errored, so the fix gets its own run` : "no item was seen"}${cleared ? `; the earlier record for ${cleared.branch} is removed` : kept}\n`);
    return 0;
  }
  const evidenceId = computeEvidenceId(manifest, dirname(path));
  const reportSha256 = createHash("sha256").update(html).digest("hex");
  const outcome = failed ? "fail" : ran ? "seen" : "none";
  const key = recordAppRun(flags.repo, { outcome, seen: ran, notRun, ...(failed ? { failed } : {}), report: out, evidenceId, reportSha256 });
  if (!key) return noRecord(flags.repo);
  if (failed) {
    process.stdout.write(`evidence: recorded as failed for ${key.branch}@${key.sha.slice(0, 8)}: ${failed} item(s) failed${errored ? `, ${errored} errored` : ""}; until a run sees a check and fails none, opening the pull request asks the user\n`);
    return 0;
  }
  process.stdout.write(`evidence: recorded for ${key.branch}@${key.sha.slice(0, 8)} (${evidenceId})\n`);
  return 0;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
