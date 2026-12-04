# Review · Workbench Views menu

- Status — Finalized
- Date and reviewer — 2026-12-04, independent research implementer.
- Revision — Desktop source SHA-256 `07746780204074b8e53799a6a41b6bc7f8917c288fd65c7b19d8e3ba30eb6bb9` and build SHA-256 `852cbf3ba2ec306b9646e03cd3ed68f86d6c25454bf7b61a27c4ac9b21ed6aa2`. Each digest is over sorted lines of SHA-256 and relative paths from the input or generated directories.
- Authorized scope — [T-043](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, disposable forest and profile.

## Checks

- Type checking, build, all 49 tests, and difference whitespace checks passed.
- `bun scripts/launch.ts --reader-smoke --views-menu` passed for keyboard opening and Escape focus restoration. Views focused open docked and native Explorer instances without duplication. Closing from either placement restored Explorer to its left dock on reopening and kept the selected file. The focused `--explorer-panel` regression also passed. [Native fixtures](../../../desktop/scripts/research-loop-smoke.mjs)
- Recomputed both snapshot digests and independently reran `--reader-smoke --views-menu` on the unchanged build. The top-bar menu received keyboard focus when opened and returned focus to its trigger on Escape. Selecting Explorer focused the existing docked panel or its native window, with one Explorer instance in either state. Closing it from both locations and selecting it again restored the left dock and preserved the selected PDF. The native check used the default Windows display scale.
- The Views registry rebuilds its entries on open and hides itself when the workbench is unavailable. Its Explorer entry invokes the same workbench panel lifecycle as the Explorer toggle. [Views registry](../../../desktop/src/renderer/views.ts) · [Workbench integration](../../../desktop/src/renderer/main.ts) · [Panel lifecycle](../../../desktop/src/renderer/workbench/workbench-panel.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence |
| --- | --- | --- |
| T-043 | Verified | Views lists File Explorer while a forest is open. Native checks passed for focusing either placement without duplication, restoring the default dock after either close path, and retaining selection across reopen. [Views smoke check](../../../desktop/scripts/research-loop-smoke.mjs) |
