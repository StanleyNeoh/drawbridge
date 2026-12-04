# Review · PDF deletion and anchored conversations

- Status — Draft
- Date — 2026-12-04
- Revision — `00e9c3277a2fadf1dc170c57a5618ae18811145a` with the `desktop/` diff identified by `4314eaa0aac23d01cab570b16d473079292c8027` using `git -c core.safecrlf=false diff --binary -- desktop | git hash-object --stdin`.
- Authorized scope — [T-031](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, local mock. The focused test used `two-columns.pdf` at a 1244 × 821 CSS-pixel viewport and device pixel ratio 1. The workbench test forced a device pixel ratio of 1.5.

## Checks

- `bun run check`, `bun run build`, `bun test`, and `git diff --check` passed. The 45 automated tests include stale confirmation, PDF identity after replacement, and recovery after partial chat deletion. [Store regression](../../../desktop/src/store/forest-store.test.ts)
- `bun scripts/launch.ts --reader-smoke --pdf-deletion` passed. The dialog listed two directly anchored conversations and two descendant branches. Cancel kept the PDF and all four chat records. Confirm removed them from disk and Explorer. The unrelated conversation remained after reopening. [Focused Electron check](../../../desktop/scripts/research-loop-smoke.mjs)
- `bun scripts/launch.ts --smoke` passed, including ordinary file and folder deletion. [Workbench smoke](../../../desktop/scripts/smoke.mjs)
- The full reader smoke run timed out waiting for the **Selected passage** menu before reaching the focused deletion flow. [Passage menu check](../../../desktop/scripts/selected-passage.mjs)

## Verdicts

Independent review pending.
