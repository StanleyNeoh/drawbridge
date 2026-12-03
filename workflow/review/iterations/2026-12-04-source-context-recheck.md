# Review · Anchored source context recheck

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. Host build SHA-256 `934bc790de583e7710ab09cc772248438b383e2389db81ab53e1ac5ba2cc4e08`.
- Authorized scope and task IDs — [T-003](../../work/TASKS.md#tasks). Recheck F-001 through F-003 from the [first review](2026-12-04-source-context.md).
- Environment, fixtures, and coverage limits — Windows x64 build 26300 and Bun 1.3.14, using controlled provider replies.

## Checks

- The independent reviewer matched the host build hash and reran `bun run check` and the context, job, and provider suites. All 14 focused tests passed. The implementer's `bun run build` passed.
- The [long-selection regression](../../../desktop/src/research/context/source-context.test.ts) verifies a 6,000-character excerpt with the enclosing heading and focus marker for the supplied portion of the selection. The [same retrieval limit](../../../desktop/src/research/context/source-context.ts) applies to PDF seed and expansion, and reports the excess. The [job access gate](../../../desktop/src/research/conversation/forest-jobs.ts) applies effective forest and tree permissions to reused non-root citations and their expansion.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-003 | Verified | The initial context, source expansion, and ancestor-history checks passed. Independent checks reproduced all three original inputs on the revised code and verified the observed results below. |

## Findings

- F-001 resolved. A 12,000-character selection after a 2,200-character prelude sent 6,000 characters of Markdown, with focus markers around the supplied part and `# Long study` in the heading metadata. [Excerpt construction](../../../desktop/src/research/context/source-context.ts)
- F-002 resolved. On a synthetic 26-page PDF, sequential expansions included pages 13–24 and explicitly reported pages 25–26 as beyond the context limit. The assembled evidence contained each page from 1 through 24 once. [PDF retrieval and limit](../../../desktop/src/research/context/source-context.ts)
- F-003 resolved. An explicit denial excluded the non-root cited passage, including after carrying approval forward. With `ask`, the passage was included only after carried approval. With `allow`, the passage was included. Each branch preserved the previous assistant role and marked selection. [Branch access gate](../../../desktop/src/research/conversation/forest-jobs.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
