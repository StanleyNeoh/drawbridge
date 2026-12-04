# Review · Native panel scaling recheck

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — Desktop source archive SHA-256 `c4cbb64266699c110768d3f924ce1ba074726af80a6fd595772a0c5a287b6389` based on `4835616c73a4285308a8ae48f038f0ab2d9c8d2b`.
- Authorized scope — [T-035](../../work/TASKS.md#tasks), resolving F-001 from the [prior review](2026-12-04-panel-and-research-foundations.md).
- Environment — Windows 11 Home 26H2 build 26300.10075 with Electron 45.6.0 at device pixel ratio 1.5. Disposable forest and profile, with a synthetic hosted response.

## Checks

- Combined `bun run check`, `bun run build`, `bun test` (47 tests), and `git diff --check` passed.
- Both raw panels opened as separate windows, moved and resized after fractional pointer coordinates, docked and detached by dragging, and retained the displayed JSON and source-details state. The focused probe used the [native panel automation](../../../desktop/scripts/workbench-panels.mjs). The prior review verified these outcomes for both raw panels and citation evidence at 100% scale.
- The independent rebuild matched the renderer and host hashes of the checked build. Both native probes passed independently at 150%. Raw Response reproduced the original fractional movement from screen X 351.6354064941406 to 386.63543701171875 and moved successfully.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-035 | Verified | Both native raw panels moved, resized, docked, and detached at 150% scale, with their JSON details intact. The earlier review verified all existing consumers at 100% scale. Repeat the shared panel checks for the text viewer in T-033. |

## Findings

- F-001 resolved. Shared pointer tracking rounds screen coordinates before deriving the integer move and resize bounds sent to the host. [Workbench panel](../../../desktop/src/renderer/workbench/workbench-panel.ts)
