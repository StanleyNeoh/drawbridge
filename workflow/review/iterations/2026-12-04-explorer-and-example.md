# Review · Explorer and Example forest

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-934bc790/) has host SHA-256 `934bc790de583e7710ab09cc772248438b383e2389db81ab53e1ac5ba2cc4e08` and renderer SHA-256 `77596731d18a0c0137418095f29567a2f080b58bffb3199afa1198dce95d5655`.
- Authorized scope and task IDs — [T-001, T-010, T-011, T-013, and T-016](../../work/TASKS.md#tasks).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Electron 45.6.0, Bun 1.3.14. Native smoke in ordinary PowerShell used 1.5 DPR, fresh disposable forest profiles and public assets. The example check blocked external HTTP and HTTPS requests.

## Checks

- `bun run check`, `bun run build`, and the [storage tests](../../../desktop/src/store/forest-store.test.ts) passed. The move test replayed an interruption after the filesystem rename, checked the manifest and backup, notes, marks, anchored chats, path boundaries and occupied destinations, then moved the directory back.
- [Native smoke](../../../desktop/scripts/smoke.mjs) verified both bundled PDFs, the initial guide, byte identity and preservation, directory changes, aligned labels through expansion, and the shared context menus on Explorer and selected source passages. It also exercised canceled drag, self-drop, file and folder relocation, retained open Markdown content and a relocated saved chat anchor.
- The supplied paper asset SHA-256 was `d87d482d5ae7960e2e43d7dd6d21377e60e73e8fce1bf2a01aff7aca8a08c537`.
- The independent reviewer matched the frozen host and renderer hashes and reran the full native smoke successfully. The candidate's `main.css` SHA-256 was `659708fceba9c04b75fca97626a55bb6d7bd99f44f400e494d3417ef8c986b62`. The bundled PDFs matched both source assets.
- An independent 1.5-DPR fixture put a folder, file, and chat at each of two depths. Sibling labels aligned and folding preserved their positions. Native Explorer menus remained inside all four viewport corners, wrapped on Arrow Up and Arrow Down, dismissed on click-away, and returned focus on Escape.
- The native chat check opened the selected passage menu by right-click and Shift+F10, chose **Explain this** by keyboard, and verified the exact `factor of one` anchor in the saved branch. The native PDF image-region keyboard check failed as documented in F-001.
- Independent storage replay rejected an occupied destination and a move into a descendant. Reopening after the rename rewrote the manifest and backup, tree and forest directory exclusions, notes, highlights, source chats, and citation anchors while retaining resource, tree, chat, and evidence IDs. The adjacent `readings-old/` folder retained its location, and moving the directory back restored its original path. [Move recovery](../../../desktop/src/store/forest-store.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-001 | Verified | The smoke test opened two directories and observed the full resolved path beside each folder name. |
| T-010 | Verified | Folder, file, and chat labels aligned at the root and at a nested depth. Folding and unfolding left the labels in place and preserved child indentation. |
| T-011 | Needs changes | Shared menus, the tested keyboard and pointer paths, edge placement, vertical focus, Escape, click-away, and preservation of the chat passage passed. After selecting a PDF image region, Shift+F10 failed to open the passage menu. Resolve and rerun F-001. |
| T-013 | Verified | Native file and folder drops preserved the open Markdown pane and its anchored chat. Interrupted replay, metadata, stable IDs, return moves, canceled drops, occupied destinations, self-drops, and descendant rejection passed. |
| T-016 | Verified | With external requests blocked in a fresh profile, both PDFs appeared and the guide opened first. The paper matched the supplied asset byte for byte, and reopening preserved the file and its modification time. |

## Findings

- F-001 · Medium. After selecting an image region on the scanned fixture's chart, the active control remained **Select region** and Shift+F10 produced no Drawbridge menu. The shared passage keyboard handler requires a DOM text range, which an image region does not supply. Route keyboard opening for an active image-region selection through the shared menu. Rerun Shift+F10, navigation, dismissal, and action execution after selecting the scanned chart. [Reader selection handlers](../../../desktop/src/renderer/reader/reader.ts) · [Passage keyboard handler](../../../desktop/src/renderer/workbench/passage-actions.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
