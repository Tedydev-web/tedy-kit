import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean, networkCapture } from "./client.mjs";
import { pngPixelHash } from "../../lib/png-pixels.mjs";

function identify(bytes, mime, name) {
  const head = bytes.subarray(0, 16).toString("latin1");
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (head.startsWith("\xff\xd8\xff")) return "jpeg_pipe";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "webp_pipe";
  if (/^GIF8[79]a/.test(head)) return "gif";
  if (head.slice(4, 8) === "ftyp") return "mov";
  if (head.startsWith("\x1a\x45\xdf\xa3")) return "matroska";
  if (head.startsWith("%PDF-")) return "pdf";
  if (/^\s*(?:<!doctype|<html|<svg|<\?xml)/i.test(bytes.subarray(0, 512).toString())) throw new Error("unexpected content type");
  if (/^(?:text\/(?:plain|csv|markdown)|application\/(?:json|x-ndjson|x-log))$/.test(mime) || (mime === "application/octet-stream" && /\.(?:txt|log|csv|md|jsonl?)$/i.test(name))) return "text";
  throw new Error("unsupported or corrupt media");
}

function run(command, args, dir, budget) {
  const timeout = Math.min(10000, budget.until - Date.now());
  if (timeout <= 0) throw new Error("preview time limit");
  const result = spawnSync(command, args, {
    cwd: dir, timeout, killSignal: "SIGKILL", maxBuffer: 10 * 1024 ** 2,
    env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", HOME: dir, LC_ALL: "C" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error?.code === "ENOENT") throw new Error(command + " unavailable");
  if (result.status !== 0 || !result.stdout.length) throw new Error(command + " failed or exceeded preview limits");
  return result.stdout;
}

function save(path, bytes, budget) {
  if (bytes.length > budget.output) throw new Error("preview output limit");
  budget.output -= bytes.length;
  writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
  return path;
}

function render(dir, id, format, bytes, options, budget) {
  const output = (suffix, png) => save(join(dir, id + "-" + suffix + ".png"), png, budget);
  if (options.page && format !== "pdf") throw new Error("--page requires a PDF");
  const timed = ["mov", "matroska", "gif"].includes(format);
  if (options.at !== undefined && !timed) throw new Error("--at requires a video or GIF");
  if (format === "png") {
    if (!pngPixelHash(bytes)) throw new Error("invalid PNG or pixel limit");
    return { image: output("image", bytes) };
  }
  const input = join(dir, id + ".input");
  writeFileSync(input, bytes, { mode: 0o600, flag: "wx" });
  try {
    if (format === "pdf") {
      const page = String(options.page ?? 1);
      const png = run("pdftoppm", ["-f", page, "-l", page, "-singlefile", "-scale-to", "1600", "-png", input], dir, budget);
      return { page: Number(page), image: output(page, png), coverage: "one PDF page only" };
    }
    const args = ["-v", "error", "-max_alloc", "134217728", "-max_pixels", "33554432", "-protocol_whitelist", "file", "-threads", "1", "-f", format];
    const frame = (seconds, suffix) => {
      const seek = seconds ? ["-ss", String(seconds)] : [];
      const png = run("ffmpeg", [...args, ...seek, "-i", input, "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=w=min(1800\\,iw):h=min(1800\\,ih):force_original_aspect_ratio=decrease", "-threads", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"], dir, budget);
      return output(suffix, png);
    };
    if (!timed) return { image: frame(0, "image") };
    const probe = JSON.parse(run("ffprobe", [...args, "-show_entries", "format=duration:stream=codec_type,duration", "-of", "json", input], dir, budget));
    const video = probe.streams?.find((s) => s.codec_type === "video");
    if (!video) throw new Error("no video stream");
    const duration = Number(video.duration ?? probe.format?.duration);
    const known = Number.isFinite(duration) && duration > 0;
    if (known && options.at >= duration) throw new Error("timestamp outside duration");
    const targets = options.at !== undefined ? [options.at] : known ? [0, 0.2, 0.4, 0.6, 0.8, 0.95].map((fraction) => Number((fraction * duration).toFixed(3))) : [0];
    const frames = [];
    const missed = [];
    for (const seconds of new Set(targets)) {
      try {
        frames.push({ seconds, path: frame(seconds, frames.length) });
      } catch (error) {
        if (!frames.length) throw error;
        missed.push(seconds);
      }
    }
    return { duration: known ? duration : null, frames, missed, audio: probe.streams.some((s) => s.codec_type === "audio") ? "not transcribed" : "none", coverage: "sampled seek times only" };
  } finally {
    rmSync(input, { force: true });
  }
}

export async function preview(client, item, options, budget, directory) {
  if (/\.har(?:\.json)?\s*$/i.test(item.fileName)) throw new Error("network capture withheld");
  if (item.fileSize > Math.min(64 * 1024 ** 2, budget.bytes)) throw new Error("download limit");
  const { bytes, type } = await client.readEvidence("/api/v3/attachments/" + item.id + "/content", budget);
  if (!bytes.length || (item.fileSize != null && Number(item.fileSize) !== bytes.length)) throw new Error("file size mismatch");
  if (item.digest) {
    const algorithm = String(item.digest.algorithm).toLowerCase().replace("-", "");
    if (!["md5", "sha256", "sha1"].includes(algorithm) || createHash(algorithm).update(bytes).digest("hex") !== String(item.digest.hash).toLowerCase()) throw new Error("attachment digest mismatch or unsupported");
  }
  const mime = item.contentType?.split(";")[0].toLowerCase() || "application/octet-stream";
  const format = identify(bytes, mime, item.fileName);
  const family = { png: "image", jpeg_pipe: "image", webp_pipe: "image", gif: "image", mov: "video", matroska: "video", pdf: "application/pdf" }[format];
  for (const value of [type, mime]) {
    if (!value || value === "application/octet-stream") continue;
    if (family ? value !== family && !value.startsWith(family + "/") : !/^(text\/|application\/(?:json|x-ndjson|x-log))/.test(value)) throw new Error("unexpected content type");
  }
  if (format !== "text") return render(directory(), item.id, format, bytes, options, budget);
  if (options.page || options.at !== undefined) throw new Error("cannot seek in text");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, 16384), { stream: bytes.length > 16384 });
  if (text.includes("\0")) throw new Error("binary text file");
  if (networkCapture(text)) throw new Error("network capture withheld");
  return { text: clean(text).slice(0, 4096), truncated: bytes.length > 16384 || text.length > 4096 };
}
