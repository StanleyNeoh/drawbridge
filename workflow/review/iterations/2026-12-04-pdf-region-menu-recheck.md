# Review · Selected PDF region menu

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-35381d24/) has renderer SHA-256 `df76ad86155fbd5964a972fc506010160bdc6b892440a4d02fc54ccea4933948`.
- Authorized scope and task IDs — [T-011](../../work/TASKS.md#tasks). Recheck the [PDF image-region keyboard finding](2026-12-04-explorer-and-example.md).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Electron 45.6.0 and Bun 1.3.14. Native Windows smoke used the bundled mixed-scan fixture with a disposable profile.

## Checks

- `bun run check`, `bun run build`, and all 38 tests passed. The focused command `bun scripts/launch.ts --reader-smoke --region-menu` passed on the frozen renderer. After drawing the scanned chart selection, Shift+F10 opened the menu, ArrowDown moved focus, Escape returned focus to the region's PDF page, and a pointer action still saved a note on the original image region.
- Earlier independent checks covered Explorer and Markdown, PDF text and chat menus, including all four viewport corners. [Earlier review](2026-12-04-explorer-and-example.md).
- The independent reviewer matched the renderer hash and reran `bun scripts/launch.ts --reader-smoke --region-menu` in native Electron from the frozen copy. The host hash was `35381d243e5f4458c141a047d05f6c8153dea459f2184756bbbc5e6b15e8d502`. The stylesheet hash matched the earlier batch. [Focused native check](../../../desktop/scripts/research-loop-smoke.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-011 | Verified | The revised reader opens the shared vertical menu with Shift+F10 on the selected scanned chart. Navigation, Escape and focus restoration, and preservation of the region through a subsequent pointer action passed. The earlier review supplies evidence for the unaffected Explorer, PDF text, Markdown, and chat menu behavior. |

## Findings

- F-001 resolved. The PDF page receives focus after region selection and routes the keyboard gesture through the same menu as right-click. The persisted note remained anchored to the selected image region. [Reader](../../../desktop/src/renderer/reader/reader.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
