# Review · Tabbed native windows

- Status — Finalized
- Date and reviewer — 2026-12-04, independent Codex reviewer.
- Revision or build — `f83bdd3999fdf9f892b9a2be66032027285ea903` with workspace changes. SHA-256 of the exact renderer `main.js` is `7abd91f200ccef2979df6e9ba8266cb53c40ee6f53019e680b616b39afe22a92`, `main.css` is `5efde26cf7eb8ab3567e416cf24705afd7284af877a6aa97d0c7002c3533b53e`, `popout.html` is `ee4b303c57a8cc3f770e35db0ffe2ca7fc4d8f82b5a38957e2912cada73ca6b5`, and Electron main `src/host/main.cjs` is `d138c7b9c8170be41efbda80374c65e3ec376d55a3fa0ad5170d639412b31d5c`. The [smoke script](../../../desktop/scripts/window-tabs-smoke.mjs) is `6d84d5efef15b4b601e6e717afce7b69c859d70ab6818ab905212b8217adef2d`.
- Authorized scope — [T-046](../../work/TASKS.md), prerequisite for T-049.
- Environment — Windows x64 26H2 build 26300.10075, Electron 45.6.0, Playwright Core, fresh profile and disposable copy of `desktop/fixtures/windows/forest`. Source build and local mock.

## Checks

- `bun run check` and `bun run build` passed. `bun test` passed 54 tests across nine files.
- `bun scripts/window-tabs-smoke.mjs` passed. With two PDF tabs and a separate conversation group open, switched PDF and conversation tabs in detached windows, docked each group back, verified fullscreen entry and exit in both layouts and measured the restored dimensions. Also verified Explorer fullscreen, selected and annotated a passage in the detached PDF, and submitted a question in a detached conversation.
- Independent review matched all five recorded hashes and reran `bun run check` and `git diff --check`. In disposable native Electron windows with Playwright Core and a fresh profile, closing a detached PDF tab by mouse preserved its sibling and the conversation group. Redocking preserved the remaining PDF. Pressing Delete on a detached conversation tab selected and focused its sibling. The window Close action removed the conversation group and kept the docked PDF.
- An independent computed-style check compared selected and inactive PDF tabs before detaching and again after detaching in both themes. The theme setting reached the child document. Its tab styles lost the selected-state color and background distinction (W-01).
- Rendering and focus checks used the recorded Windows build at default device scale. Other Windows configurations were outside this review.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-046 | Needs changes | Docking, tab opening and closing, keyboard focus, fullscreen round trips, and detached content interaction passed. The detached tab strip loses the visual selected state in both themes (W-01). |

## Findings

- W-01 (Medium) — Detached tabs should retain the visible selected and inactive distinction when switching tabs. Docked tabs computed distinct foreground and background colors. Detached tabs in both themes computed identical foreground colors and transparent backgrounds for the selected and inactive tabs. The popup root in [entry-windows.ts](../../../desktop/src/renderer/workbench/entry-windows.ts) omits the class that provides the Dockview theme tokens. Apply the Drawbridge Dockview theme to the popup root and recheck selection styling in light and dark mode alongside the native tab and fullscreen smoke.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
