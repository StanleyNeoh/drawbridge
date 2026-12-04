# Review · Raw inspector source disclosure recheck

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — Desktop source archive SHA-256 `ecfef28c02e861ae7d205a99f971f4e7bd22124e9d21c752636e8a252d3bae10` based on `4835616c73a4285308a8ae48f038f0ab2d9c8d2b`.
- Authorized scope — [T-033](../../work/TASKS.md#tasks), following the [text viewer review](2026-12-04-raw-text-viewer.md).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, disposable forests and profiles, local mock and synthetic hosted transport.

## Checks

- The integrated chat run exposed that resetting tree expansion remounted and closed the source disclosure before detachment. The correction resets the JSON tree while keeping that disclosure mounted for the same payload.
- `bun run check`, `bun run build`, `bun test` (51 tests), `git diff --check`, and the workspace source comparison passed.
- `bun scripts/raw-text-smoke.mjs .` passed on the frozen build, including preservation of an open Raw Response source disclosure through both tree controls, the original short, long, and embedded JSON string cases in both views, and native docking and detachment. [Raw viewer fixture](../../../desktop/scripts/raw-text-smoke.mjs)
- The complete `bun scripts/chat-smoke.mjs` passed on the corrected frozen build. It covered Raw Request disclosure and copying before and after detachment, request and response source, the formatted synthetic DeepSeek reply, reply copying, and branch restoration. [Chat fixture](../../../desktop/scripts/chat-smoke.mjs)
- The full workbench and citation smokes passed on the preceding [integrated closeout build](2026-12-04-workbench-closeout.md).
- Independent verification matched the archive hash, passed type checking, and confirmed from the code and focused native check that tree resets keep the source disclosure open. Both raw inspectors still opened long and embedded strings, and the text viewer preserved its original text and expanded JSON through native window transitions.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-033 | Verified | The original raw string and panel acceptance checks passed. Expand all and Collapse all kept the open source disclosure and its exact text intact. The full chat check confirmed copy and detachment behavior on the corrected build. |

## Findings

- Resolved. Each capture retains its mounted source disclosure while tree controls reset only the JSON tree. [Raw inspector](../../../desktop/src/renderer/chat/raw-inspector.tsx)
