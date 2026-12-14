import { createHash } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";

const MAX_BYTES = 64 * 1024 * 1024;
const CHANNELS = [1, 0, 3, 1, 2, 0, 4];
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function parsePng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
  const channels = CHANNELS[color];
  if (!width || !height || width * height * 8 > MAX_BYTES || !channels || compression || filter || interlace > 1) return null;
  if (![1, 2, 4, 8, 16].includes(depth) || (color === 3 && depth === 16) || (channels > 1 && depth < 8)) return null;

  const compressed = Buffer.allocUnsafe(bytes.length);
  let used = 0;
  let palette, alpha, previous;
  let started = false;
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(at);
    const end = at + 8 + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) return null;
    const type = bytes.toString("latin1", at + 4, at + 8);
    const data = bytes.subarray(at + 8, end);
    if (at === 8) {
      if (type !== "IHDR" || size !== 13) return null;
    } else if (type === "PLTE") {
      if (palette || alpha || started || color === 0 || color === 4 || !size || size % 3 || size > 768) return null;
      if (color === 3 && size / 3 > 2 ** depth) return null;
      palette = data;
    } else if (type === "tRNS") {
      if (alpha || started || !size) return null;
      if (color === 3) {
        if (!palette || size > palette.length / 3) return null;
      } else {
        if ((color !== 0 && color !== 2) || size !== 2 * channels) return null;
        for (let i = 0; i < size; i += 2) if (data.readUInt16BE(i) >= 2 ** depth) return null;
      }
      alpha = data;
    } else if (type === "IDAT") {
      if ((started && previous !== type) || (color === 3 && !palette)) return null;
      started = true;
      used += data.copy(compressed, used);
    } else if (type === "IEND") {
      if (!used || size || end + 4 !== bytes.length) return null;
      return { width, height, depth, color, channels, interlace, palette, alpha, data: compressed.subarray(0, used) };
    } else if (!/^[a-z][a-zA-Z]{3}$/.test(type)) return null;
    previous = type;
    at = end + 4;
  }
  return null;
}

function paeth(left, up, corner) {
  const a = Math.abs(up - corner);
  const b = Math.abs(left - corner);
  const c = Math.abs(left + up - 2 * corner);
  if (a <= b && a <= c) return left;
  return b <= c ? up : corner;
}

function unfilter(row, previous, stride, filter) {
  if (!filter) return;
  for (let i = 0; i < row.length; i++) {
    const left = i < stride ? 0 : row[i - stride];
    const up = previous?.[i] ?? 0;
    if (filter === 1) row[i] += left;
    else if (filter === 2) row[i] += up;
    else if (filter === 3) row[i] += (left + up) >> 1;
    else row[i] += paeth(left, up, previous?.[i - stride] ?? 0);
  }
}

function decodePixels({ width, height, depth, color, channels, interlace, palette, alpha, data }) {
  const bits = channels * depth;
  const passes = [];
  let expected = 0;
  for (const [x, y, dx, dy] of interlace ? ADAM7 : [[0, 0, 1, 1]]) {
    if (x >= width || y >= height) continue;
    const pitch = Math.ceil(Math.ceil((width - x) / dx) * bits / 8);
    expected += (pitch + 1) * Math.ceil((height - y) / dy);
    passes.push({ x, y, dx, dy, pitch });
  }
  if (expected > MAX_BYTES) return null;
  let raw;
  try {
    const { buffer, engine } = inflateSync(data, { maxOutputLength: expected, info: true });
    if (buffer.length !== expected || engine.bytesWritten !== data.length) return null;
    raw = buffer;
  } catch {
    return null;
  }

  const pixels = new Uint16Array(width * height * 4);
  const max = 2 ** depth - 1;
  const scale = 65535 / max;
  const transparent = alpha && color !== 3 ? Array.from({ length: channels }, (_, i) => alpha.readUInt16BE(i * 2)) : null;
  const samples = new Uint16Array(4);
  let at = 0;
  for (const { x, y, dx, dy, pitch } of passes) {
    let previous;
    for (let py = y; py < height; py += dy) {
      const filter = raw[at++];
      if (filter > 4) return null;
      const row = raw.subarray(at, at + pitch);
      at += pitch;
      unfilter(row, previous, Math.ceil(bits / 8), filter);
      previous = row;
      let bit = 0;
      for (let px = x; px < width; px += dx) {
        const target = (py * width + px) * 4;
        for (let c = 0; c < channels; c++, bit += depth) {
          const offset = bit >> 3;
          samples[c] = depth === 16 ? row.readUInt16BE(offset) : (row[offset] >> (8 - depth - (bit & 7))) & max;
        }
        const first = samples[0];
        if (color === 3) {
          const index = first * 3;
          if (index >= palette.length) return null;
          for (let c = 0; c < 3; c++) pixels[target + c] = palette[index + c] * 257;
          pixels[target + 3] = (alpha?.[first] ?? 255) * 257;
        } else {
          pixels[target] = first * scale;
          pixels[target + 1] = (channels >= 3 ? samples[1] : first) * scale;
          pixels[target + 2] = (channels >= 3 ? samples[2] : first) * scale;
          const opacity = color === 4 || color === 6 ? samples[channels - 1] : max;
          pixels[target + 3] = transparent?.every((v, i) => v === samples[i]) ? 0 : opacity * scale;
        }
      }
    }
  }
  return pixels;
}

export function pngPixelHash(bytes) {
  const png = parsePng(bytes);
  const pixels = png && decodePixels(png);
  return pixels ? createHash("sha256").update(bytes.subarray(16, 24)).update(pixels).digest("hex") : null;
}
