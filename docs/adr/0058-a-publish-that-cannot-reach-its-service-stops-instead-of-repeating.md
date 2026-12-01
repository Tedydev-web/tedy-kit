# 0058: A publish that cannot reach its service stops instead of repeating

Status: accepted 2026-12-01 (user decision: the posting batch of the plan for the remaining audit batches, approved at the prompt with the other four, one release after all five). Reverses no earlier decision.

## Context

An audit of the kit on 2026-12-01, re-checked on v0.36.2, found four ways a publish could repeat itself or leak a value.

- `github-write.mjs` ends every failure that came before a write with `github-write: nothing was written`. The line is true and says nothing about what to do next. On 2026-11-27 the gate log holds 63 failed github-write runs over about two and a half hours of connection timeouts to GitHub. 31 of them failed on the same read before any write; 6 failed after a write was sent. The rows carry no session id, so how many sessions ran them is not known.
- `requestJson` waited for any `Retry-After` a server sent, up to three times. A reply of `86400` would hold the record lock for three days.
- `doc-comment-file.mjs` saved an item as posted only after the comment was read back. A write that went out followed by a read-back that failed left the item unposted, and the next `--apply` posted it again.
- The secret shape that every redactor and lint builds on missed four token forms: a GitHub fine-grained token, a Google refresh token, a Google client secret and a Figma OAuth token. One of them was matched by a second constant used only by the push check.

## Decision

1. **A failure to reach GitHub says to stop.** When the error of a github-write run that sent nothing reads as a network failure, the last line says GitHub could not be reached, nothing was written, the session stops and tells the user, and the command runs again only once `gh api user -q .login` answers. Other failures keep their line. A failure after a write keeps its line too.
2. **A wait longer than a minute is not taken.** `requestJson` retries after a `Retry-After` of at most 60 s. Above that it fails at once, names the wait, and sends nothing more.
3. **A Doc comment is saved as posted when its write returns.** The item is written with `readBack: false` and no id before the read-back. A failed read-back leaves it posted, names it, and says to find it in the Doc. Its card shows the tick without a link.
4. **One secret shape.** The four forms join `SECRET_SHAPE` in `api-request.mjs`. The push check's own constant goes, since every form it held is now in the shared one.

## Consequences

- A session that meets a long outage stops after one failed run, if it follows the line. Nothing enforces that.
- A service that asks for a wait over a minute is not used until the next run. GitHub asks for one minute when it sends no header.
- A Doc comment whose read-back failed is not posted twice, and its id stays unknown until someone finds it in the Doc.
- The Figma OAuth prefixes are taken from the audit's probe and not from Figma's documentation.
- Network failures are recognised by the text `gh` prints. A new wording of the same failure falls back to the old line.

## Prior art

- GitHub Docs, Best practices for using the REST API (public docs, studied 2026-12-01, via web)
  - https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api "and throw an error after a specific number of retries"
  - https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api "Continuing to make requests while you are rate limited may result in the banning of your integration."
  - Lesson: the service that the kit posts to asks clients to wait as told, give up after a fixed number of tries, and not keep sending.
  - Taken: a bounded wait and a failure that tells the session to stop. Not taken: waiting out a long `Retry-After` inside a run that holds a lock.

- tedy-kit Doc comment writer (MIT, studied 2026-12-01, via local)
  - plugin/lib/gdoc-comments.mjs:269 "afterWrite();"
  - Lesson: the writer already called back the moment the write returned, and that callback only appended a ledger line nothing reads.
  - Taken: the callback also marks the item posted and saves it. Not taken: listing the Doc's comments before every post to find a copy, which costs a read per item.

no social prior art: 2026-12-01 reddit: "agent kept retrying post command network timeout duplicate comments"; x: "claude code retried command duplicate comment network"

position: none (no position page covers retrying a publish after a failure)
