const LINK = /\bGH-(\d+)\b/g;

export const fakeRuntime = Object.freeze({
  connect: () => ({ request: async () => null, me: async () => "me" }),
  gatherFacts: async (id, { issues }) => issues[id],
  statusPreview: (item, status, assignee) => `node <plugin>/scripts/fake-tracker.mjs move ${item.id} "${status}"${assignee ? ` --to "${assignee}"` : ""}`,
  statusItem: (update, status, assignee) => ["fake-tracker.mjs", "move", String(update.id), status, ...(assignee ? ["--to", assignee] : [])],
  generatedFor: () => null,
});

export const fakeTracker = Object.freeze({
  type: "fake",
  label: "Fake Tracker",
  cli: "fake-tracker.mjs",
  writeVerbs: Object.freeze(["create"]),
  applyVerbs: Object.freeze(["move"]),
  ref: Object.freeze({
    example: "GH-<n>",
    noneExample: "GH-none: <reason>",
    hasRef: (body) => /\bGH-\d+\b/.test(body),
    hasNone: (body) => /^GH-none:[ \t]*\S/.test(body),
    first: (text) => text?.match(/\bGH-(\d+)\b/)?.[1],
    format: (id) => `GH-${id}`,
  }),
  linkedIds: (text) => [...new Set([...String(text ?? "").matchAll(LINK)].map((match) => Number(match[1])))],
  token: null,
  runtime: async () => fakeRuntime,
  summarize: (verb, positional) => `Fake ${verb} ${positional[0] ?? "?"}`,
});
