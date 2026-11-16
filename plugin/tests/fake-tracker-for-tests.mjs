const LINK = /\bGH-(\d+)\b/g;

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
});
