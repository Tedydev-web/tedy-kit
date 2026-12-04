const text = (content) => (Array.isArray(content) ? content.map((part) => part.text ?? "").join("\n") : String(content ?? ""));

export function parseStream(raw) {
  const events = raw.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  const results = new Map();
  const toolUses = [];
  for (const event of events) {
    for (const part of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (part.type === "tool_use") toolUses.push({ id: part.id, name: part.name, input: part.input ?? {} });
      if (part.type === "tool_result") results.set(part.tool_use_id, { content: text(part.content), isError: part.is_error === true });
    }
  }
  return {
    init: events.find((event) => event.type === "system" && event.subtype === "init") ?? null,
    toolUses: toolUses.map((use) => ({ ...use, ...(results.get(use.id) ?? { content: "", isError: true, missingResult: true }) })),
    result: events.findLast((event) => event.type === "result") ?? null
  };
}

export function modelFact(modelUsage, model) {
  const usage = modelUsage ?? {};
  if (!usage[model]) return false;
  const total = Object.values(usage).reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0);
  return usage[model].outputTokens * 2 > total;
}
