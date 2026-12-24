const FUNCTION_HEAD = /^\s*(?:(?:(?:[{!]+|[A-Za-z_][\w-]*)\s+)*[A-Za-z_][\w-]*\(\)(?:\s+|$))+/;
const POSITIONAL = /^\$(?:([1-9@*])|\{(\d+|[@*])\}|\{@:(\d+)\}|\{(\d+):-([^{}$"'\x60]*)\})/;
const RESHAPED = /^\$\{!?(?:\d|[@*#])/;
const PLAIN_WORD = /^[\w./:=@%+,-]+$/;
const MAX_CALLED = 400;
const MAX_CALLED_CHARS = 20_000;

export const functionHead = (segment) => (segment.includes("()") ? (segment.match(FUNCTION_HEAD)?.[0] ?? "") : "");
const inQuotes = (arg) => arg.replace(/["\\$\x60]/g, "\\$&");
const asWord = (arg) => (PLAIN_WORD.test(arg) ? arg : `"${inQuotes(arg)}"`);
const splitWords = (arg) => arg.split(/\s+/).filter(Boolean).map(asWord).join(" ");

function withArguments(text, args, room) {
  let filled = "";
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    if (filled.length > room) return null;
    const char = text[index];
    if (char === "\\" && quote !== "'") {
      filled += text.slice(index, index + 2);
      index += 1;
      continue;
    }
    const found = char === "$" && quote !== "'" ? text.slice(index, index + 200).match(POSITIONAL) : null;
    if (found) {
      const [whole, short, long, from, at, fallback] = found;
      const name = short ?? long ?? at;
      const values = from ? args.slice(Math.max(0, Number(from) - 1)) : /^[@*]$/.test(name) ? args : [args[Number(name) - 1] || (fallback ?? "")];
      filled += quote ? values.map(inQuotes).join(name === "*" ? " " : '" "') : values.map(splitWords).join(" ");
      index += whole.length - 1;
      continue;
    }
    if (char === "$" && quote !== "'" && RESHAPED.test(text.slice(index, index + 4)) && !/^\$\{#/.test(text.slice(index, index + 3))) return null;
    if ((char === '"' || char === "'") && (!quote || quote === char)) quote = quote ? null : char;
    filled += char;
  }
  return filled;
}

function functionBodies(live) {
  const order = new Map();
  const bodies = [];
  let recent = [];
  let closed = false;
  for (const part of live) {
    const names = functionHead(part.text).match(/[A-Za-z_][\w-]*/g);
    if (names) {
      for (const name of names) if (!order.has(name)) order.set(name, order.size);
      recent = names;
      closed = false;
    } else if (part.text.startsWith("}")) closed = true;
    if (part.text.includes("$") && /\$\{?[\d@*]/.test(part.text)) bodies.push({ part, recent, before: closed ? order.size : 0 });
  }
  return { bodies, runs: (body, name) => body.recent.includes(name) || order.get(name) < body.before, names: order };
}

export function calledBodies(parts, commandLine, handlersOf) {
  const called = [];
  const live = parts.filter((part) => !part.comment);
  if (!live.some((part) => part.text.includes("()"))) return { called, overflow: false };
  const { bodies, runs, names } = functionBodies(live);
  if (!bodies.length || !names.size) return { called, overflow: false };
  const shifts = live.some((part) => /\b(?:shift|set)\b/.test(part.text));
  const seen = new Set();
  let room = MAX_CALLED_CHARS;
  const queue = [...live];
  for (const part of queue) {
    const { words, argumentsAfter } = commandLine(part.text.slice(functionHead(part.text).length));
    for (const [at, name] of words.entries()) {
      if (!names.has(name)) continue;
      const args = argumentsAfter(at);
      for (let skip = 0; skip <= (shifts ? args.length : 0); skip += 1) {
        const key = JSON.stringify([name, ...args.slice(skip)]);
        if (seen.has(key)) continue;
        seen.add(key);
        for (const body of bodies) {
          const text = runs(body, name) ? withArguments(body.part.text, args.slice(skip), room) : body.part.text;
          if (text === body.part.text) continue;
          if (text === null || called.length >= MAX_CALLED) return { called, overflow: true };
          room -= text.length;
          const filled = { ...body.part, text };
          for (const made of [filled, ...handlersOf(filled)]) {
            called.push(made);
            queue.push(made);
          }
        }
      }
    }
  }
  return { called, overflow: false };
}
