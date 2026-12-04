# Review · Dockable File Explorer

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — Desktop source SHA-256 `2b4bbd4e144f2a2aad84b5d58a1df96218371b94d64c08a0a951bb8a8df112e5` and build SHA-256 `7cc7bca51e1246c4b917fd8d863d855fb35ca61b682ddf07c868be41f681da63`. Each digest is over the sorted lines of SHA-256 and relative paths from the input or generated directories.
- Authorized scope — [T-042](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, disposable forest and profile.

## Checks

- Type checking, build, 49 tests, and difference whitespace checks passed.
- `bun scripts/launch.ts --reader-smoke --explorer-panel` passed. Explorer opened on the left by default, detached into a desktop window, moved and resized, retained the selected row and collapsed folder, opened a file, canceled keyboard rename, and moved a file while detached. Explorer docked back on the left and remained usable. Legacy closed visibility survived reopening and the Explorer button restored its default dock. [Focused smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- Independent verification matched the frozen source and build hashes and reran the focused native smoke successfully. The check confirmed that keyboard focus followed the selected row into the detached window, returned after the context menu and rename dialog closed, and was preserved when the file move rebuilt the tree.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-042 | Verified | Explorer uses the shared panel and opens in the left sidebar. The same tree remained interactive through drag-out, native move and resize, and drag-in. Selection and collapsed folder state survived detachment, and the selected file could be changed in either location. |

See the [review report guide](../../sections/deep-work/review-report.md).
