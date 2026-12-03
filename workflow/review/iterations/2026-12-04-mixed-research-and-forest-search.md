# Review · Mixed answers and forest search

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-0b94d378/) has host SHA-256 `0b94d378e8a7dd2e9b25b38f4870c772f39c32dbf5125bc44b9fb4da3e33c9f0` and renderer SHA-256 `1f7d5c160c10d6492b23e9b73f2a2e4d236a6d603920927ad4d56721f98683f2`.
- Authorized scope and task IDs — [T-007 and T-009](../../work/TASKS.md#tasks).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Electron 45.6.0 and Bun 1.3.14. Deterministic structured and hosted replies use public or synthetic sources.

## Checks

- `bun run check`, `bun run build`, and 42 unit tests passed. [Context tests](../../../desktop/src/research/context/source-context.test.ts) verify expansion before hosted generation, unchanged Markdown and Unicode native citation spans, rejection of a local citation to the earlier draft, and persisted wrapped-PDF, Markdown, and ancestor-chat citations from a hosted branch.
- [Search test](../../../desktop/src/research/context/source-context.test.ts) sees no reads before opt-in, receives only the permitted candidate path, and resolves the returned evidence after approval. Explicit denial prevents further reads. [Search scope and orchestration](../../../desktop/src/research/conversation/forest-jobs.ts).
- The native `bun scripts/research-tools-smoke.mjs` check passed against the frozen input. It approved forest search in the chat, rendered KaTeX and Unicode, displayed the exact web citation, and jumped to the exact selected Markdown passage.
- The independent reviewer matched both frozen hashes, repeated all 42 tests, and reran the [native research smoke](../../../desktop/release/.review-2026-12-04-0b94d378/scripts/research-tools-smoke.mjs) in Electron with synthetic replies.
- An [independent bundled-host fixture](../../../desktop/release/review-0b94d378-research-scope.ts) ran the V4 Pro planning, expansion, hosted Responses API, and citation phases in order. It removed a document from the tree scope while approval was pending. After one-time approval, only the still-permitted document was read. Reopening preserved the exact Unicode and math answer, its local range and native citation span, and the search activity.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-007 | Verified | The combined checks passed expansion before hosted generation, provider text format, citation validation against the unchanged final answer, and persisted source ranges and web activity. The native renderer displayed the math and reached the cited passage. |
| T-009 | Verified | The structured search call asked for approval before reading candidates, reapplied both exclusion scopes after consent, and returned passages with source IDs that resolved through local citations. |

## Findings

- No acceptance failures observed. Verification used deterministic provider replies.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
