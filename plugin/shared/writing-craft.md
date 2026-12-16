# Writing Craft, Anti-AI-Slop & Proportional Density

Load on demand when drafting or editing human-facing prose: PR bodies, commit messages, PR review comments, Doc/Figma comments, tracker items, ADRs, changelogs, reports, or messages (`0` idle tokens otherwise).

## What to protect

Keep quoted text and punctuation intact. Check names, sources, dates, units, ties and limits against the original after editing. Preserve who owns a decision, the deadline, exceptions and the strength of the conclusion. A proposed action stays a proposal until evidence confirms it happened. Keep correlation separate from cause.

In Vietnamese, omit a parenthetical English translation when the Vietnamese term is sufficient. Retain literal controls, identifiers, search terms and names the reader needs to recognize. A style sample supplies a voice only. Never transfer its facts to another person's situation.

## 1. Precedence & Stance Independence

1. **User style samples outrank everything below:** When `<profile>/style/*.md` (resolved via `profile.mjs path style/<name>.md`: `pr-comment.md`, `commit-pr.md`, `doc-figma-comment.md`, `tracker-task.md`) defines channel voice, register, or formatting, match those real samples verbatim in spirit. Never overwrite a user's channel habit to satisfy a generic style rule.
2. **Subtract, never add warmth:** AI tone is post-training residue, not missing friendliness. Strip filler and framing; never add pleasantries, stock empathy, or conversational openers.
3. **Style and stance are separate:** Tightening prose or switching register never softens disagreement, uncertainty, or factual refusals.
4. **Zero-invention lock:** Never invent a fact, date, metric, file path, quote, or concrete example during a rewrite (explicitly rejecting rewrite rules that tell the editor to add "a specific detail you know to be true"). Fluent wrongness is worse than plain accuracy.

## 2. Six Structural AI-Slop Families (English + Vietnamese)

Scan and cut these structural tells before finalizing human-facing prose:

| Family | Concrete tells to cut (EN + VI) | Replacement habit |
|---|---|---|
| **1. Staging** | Opening throat-clearing ("Let's dive in", "Here's the thing", "It's worth noting", "Hãy cùng đi sâu", "Nhìn chung,", "Tóm lại,") and closing recap paragraphs that restate what was just said | Start with the verdict, state, or decision in sentence 1; stop once the evidence ends |
| **2. Inflation** | Puffed significance ("pivotal", "paramount", "holistic", "seamless", "robust", "delve", "tapestry", "đóng vai trò then chốt", "toàn diện", "triệt để", "mượt mà", "tối ưu hóa tối đa") | State the measured effect, bound, or mechanism in plain words |
| **3. Rhythm by rule** | Mechanical tricolons ("X, Y, and Z" stacked repeatedly), negative parallelisms ("Not only X, but also Y" / "không chỉ X mà còn Y"), superficial `-ing` tail clauses ("ensuring...", "highlighting...") | Use 1 or 2 concrete items when 3 are padded; split into direct active clauses |
| **4. Formatting by rule** | Uniform bold lead-ins on every bullet, identical paragraph heights, decorative em-dash chains, abstract architecture metaphors ("architectural symphony", "cognitive lighthouse") | Mix short and medium sentences; plain bullets or prose; concrete nouns over metaphors |
| **5. Leftovers** | Chatbot residue ("Certainly!", "I hope this helps", "Great question", "Chắc chắn rồi", "Hy vọng giúp ích") and curly quotes (`“`/`”`) where verbatim straight quotes (`"..."`) are checked | Delete residue; keep straight double quotes for UI copy and PRD excerpts |
| **6. Wrong reader (§26)** | Re-explaining background the recipient already owns, writing code jargon (`BE`/`API`/`schema`) to a PM/designer, or burying a teammate's decision under audit scaffolding | Match the reader: lead with what they decide or see; keep technical rationale in private notes/reports |

## 3. Auto-Clarity & Vietnamese Grammar Floor

Short, high-density prose is the default in chat and status updates, **except** when precision or human safety outranks brevity. Drop compressed phrasing and write clear, literal, complete sentences in all 7 **Auto-Clarity** zones:

1. Security warnings, credential/key handling, and vulnerability reports.
2. Irreversible one-way doors (`[AP-<8hex>]` approval cards, merges, releases, deletes, prod ops).
3. Multi-step sequences where step order determines safety or correctness.
4. Any `AskUserQuestion` prompt and option text.
5. When the user expresses confusion, asks for explanation, or repeats the same question.
6. Text published outside chat under the user's name (PR bodies, commits, Doc/Figma comments, customer/team docs).
7. Disputed evidence, partial failures, or `UNVERIFIED:` hypotheses where nuance prevents wrong action.

**Vietnamese & ASD-STE100 floor:**
- **Preserve Vietnamese grammar and tone particles:** Words like `ạ`, `chưa`, `nha`, `nhé`, `đang`, `vẫn`, `không` carry politeness, aspect, and negation — never strip them as "filler".
- **Active voice, <=20 words/sentence** on technical instructions and error explanations.
- **No invented abbreviations** (`cfg`, `impl`, `fn`, `mgr`, `ctx` in prose unless naming an actual identifier in backticks).
- **Never drop negations, bounds, or ordering** (`not`, `only`, `before`, `unless`, `<=`, `>=`).

## 4. Rewrite Loop & Channel Voice Calibration

For non-trivial drafts (PR bodies, ADRs, reports, docs, customer/team messages):
1. **Draft for facts first** — verify every path, number, quote, and status against tool output.
2. **Audit for the 5 sticky survivors** — re-read once specifically hunting: (a) Staging opener/closer, (b) Inflated adjectives, (c) Tricolon/negative-parallelism rhythm, (d) Vague hedge verbs (`could potentially`, `may allow`, `could be used to`), and (e) Wrong-reader leaks.
3. **Preserve contextual register (Stated vs Revealed):** Formal English commits (`commit-pr.md`), one-sentence Vietnamese `ạ.` PR review comments (`pr-comment.md`), and casual Vietnamese `a/e/ko/đc/nha` Doc/Figma comments (`doc-figma-comment.md`) intentionally differ — never flatten them into one house voice.
4. **Situation-Action style updates:** Record any user voice correction as a concrete rule (`in situation X, write Y instead of Z`) or `{scene, wrong, correct}` entry in `<profile>/style/` (resolved via `profile.mjs path style/<name>.md`) rather than vague adjectives ("sound natural"). Before publishing a long draft, run a 100-word blind read: if a teammate could tell an LLM wrote it without knowing the author, strip another pass.
