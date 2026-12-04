# Review · PDF deletion and anchored conversations

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — `4835616c73a4285308a8ae48f038f0ab2d9c8d2b`. The `desktop/` diff from `00e9c3277a2fadf1dc170c57a5618ae18811145a` matched the handoff hash `4314eaa0aac23d01cab570b16d473079292c8027`.
- Authorized scope — [T-031](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, local mock. The focused test used `two-columns.pdf` at a 1244 × 821 CSS-pixel viewport and device pixel ratio 1. The workbench test forced a device pixel ratio of 1.5.

## Checks

- In a clean source snapshot, `bun run check`, `bun run build`, all 45 Bun tests, and the revision diff check passed. The store checks exercise a stale confirmation, PDF identity after replacement, and recovery after partial chat deletion. [Store regression](../../../desktop/src/store/forest-store.test.ts)
- `bun scripts/launch.ts --reader-smoke --pdf-deletion` passed in native Electron. The dialog listed two directly anchored conversations, one branch, and its child branch. A supplementary run of the same fixture reopened the forest after canceling, found the PDF and all four conversations in Explorer and on disk, then confirmed the deletion and reopened again. The unrelated chat file remained byte for byte. [Focused Electron check](../../../desktop/scripts/research-loop-smoke.mjs)
- The workbench smoke independently passed its ordinary file and folder deletion and cancellation checks, including opening a deletion dialog by keyboard and dismissing it with Escape. [Workbench smoke](../../../desktop/scripts/smoke.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-031 | Verified | The confirmation identified both directly anchored chats and the nested branch chain. Cancel preserved all five relevant items across reopening. Confirm removed the PDF and all four affected chats from Explorer and disk. The unrelated chat survived reopening. |

## Findings

- F-001 · The full reader smoke timed out waiting for the **Selected passage** menu on both the reviewed and base revisions. The timeout limits broader reader coverage. The focused deletion and ordinary Explorer deletion flows passed. [Passage menu check](../../../desktop/scripts/selected-passage.mjs)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
