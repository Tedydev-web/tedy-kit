import { readTranscriptTail } from "./hook-io.mjs";

export const pressureNote = "Context crossed 200K input tokens. Prefer bounded reads. For long work, keep decisions, failed attempts and open work in existing private notes. Never store secrets or treat notes as approval.";

export function crossing(entries) {
  let latest;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type === "CHECKPOINT" || e?.subtype === "compact_boundary" || e?.isCompactSummary) break;
    const agy = e?.type === "PLANNER_RESPONSE";
    if (agy ? e.status !== "DONE" : e?.type !== "assistant" || e.isSidechain || e.message?.model === "<synthetic>") continue;
    const usage = agy ? e : e.message?.usage;
    const id = agy ? e.step_index : e.message?.id;
    if (id == null || !usage || id === latest?.id) continue;
    const counts = [usage.input_tokens, (agy ? usage.cache_read_tokens : usage.cache_read_input_tokens) ?? 0, usage.cache_creation_input_tokens ?? 0];
    if (!counts.every(v => Number.isSafeInteger(v) && v >= 0)) return null;
    const tokens = counts.reduce((a, b) => a + b);
    if (tokens === 0) return null;
    if (latest) return tokens <= 200000 ? latest : null;
    if (tokens <= 200000) return null;
    const content = e.message?.content;
    latest = { id, read: Array.isArray(content) ? content.find(b => b?.type === "tool_use" && b.name === "Read")?.id : null };
  }
  return null;
}

export function adviseRead(input) {
  if (input.agent_id || input.agent_type || !input.transcript_path || input.tool_input?.offset != null || input.tool_input?.limit != null) return null;
  try {
    const event = crossing(readTranscriptTail(input.transcript_path, 131072));
    if (event && (!event.read || !input.tool_use_id || event.read === input.tool_use_id)) return pressureNote;
  } catch {}
  return null;
}

export function plannerCrossing(chunk) {
  if (!chunk?.text.includes('"PLANNER_RESPONSE"')) return null;
  const rows = [];
  for (const line of chunk.text.split("\n").slice(chunk.truncated ? 1 : 0)) {
    if (!line.includes('"PLANNER_RESPONSE"') && !line.includes('"CHECKPOINT"')) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return crossing(rows);
}
