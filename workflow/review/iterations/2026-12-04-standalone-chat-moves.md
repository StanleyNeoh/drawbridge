# Review · Standalone chat moves

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-35381d24/) has host SHA-256 `35381d243e5f4458c141a047d05f6c8153dea459f2184756bbbc5e6b15e8d502` and renderer SHA-256 `df76ad86155fbd5964a972fc506010160bdc6b892440a4d02fc54ccea4933948`.
- Authorized scope and task IDs — [T-014](../../work/TASKS.md#tasks).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Electron 45.6.0 and Bun 1.3.14. Native Explorer operating on a disposable forest, plus independent authoritative store assertions.

## Checks

- `bun run check`, `bun run build`, and all 38 tests passed. The native `bun scripts/launch.ts --smoke` passed on this frozen build. It dragged a standalone chat into a folder, moved that folder into another folder, and moved the standalone chat back to the root.
- [Store test](../../../desktop/src/store/forest-store.test.ts) checks anchored chat rejection, direct updates to saved locations, recovery after the folder rename, index rebuild with the committed folder, and UUID preservation after reopening.
- The independent reviewer matched both frozen build hashes and reran the type check and 23 store, discovery, and chat job tests successfully.
- An independent fixture interrupted a direct move after the chat record was saved but before the index write. Reopening the Explorer rebuilt the disk index for the committed folder. A second interruption after moving the directory and writing only one of its two chat records recovered both locations and left the adjacent `carry-old` folder's chat in place. The recovered entries matched `summarizeChat()` for each authoritative record, including after moving a chat to its parent folder and back to the root. Parent and child UUIDs and transcripts survived, the branch still pointed to its original parent message, and both pre-existing Markdown links resolved from the reopened forest. [Move and replay code](../../../desktop/src/store/forest-store.ts) · [Chat summaries](../../../desktop/src/shared/chat-summary.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-014 | Verified | Native drag and drop moved the standalone chat into and out of Explorer folders. Reopening and interrupted-write recovery preserved the committed locations in the chat records and index, including two chats carried with one moved folder. Existing branches and links retained their targets. |

## Findings

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
