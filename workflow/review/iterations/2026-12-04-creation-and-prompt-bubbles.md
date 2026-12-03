# Review · Explorer creation and prompt bubbles

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-0b94d378/) has host SHA-256 `0b94d378e8a7dd2e9b25b38f4870c772f39c32dbf5125bc44b9fb4da3e33c9f0` and renderer SHA-256 `1f7d5c160c10d6492b23e9b73f2a2e4d236a6d603920927ad4d56721f98683f2`.
- Authorized scope and task IDs — [T-012 and T-017](../../work/TASKS.md#tasks).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Electron 45.6.0 and Bun 1.3.14. Disposable native profiles, a light 800×600 chat and a dark 520×600 chat, and synthetic provider output.

## Checks

- `bun run check`, `bun run build`, and 42 unit tests passed. [Store coverage](../../../desktop/src/store/forest-store.test.ts) verifies default `.md`, explicit extensions, invalid and occupied names, and reopen with the file and empty folder intact.
- [Native Explorer smoke](../../../desktop/scripts/smoke.mjs) verified the Add folder/Add file order, keyboard opening, focused naming fields, root and folder destinations, occupied sibling rejection, and cancellation.
- [Native chat smoke](../../../desktop/scripts/chat-smoke.mjs) checks short-bubble width, multiline wrapping and selection, light and dark contrast, first-line menu alignment, keyboard focus and Escape, in-window menu placement, and stable bubble position while the menu is open.
- The independent reviewer matched the frozen host and renderer hashes. The frozen `main.css` SHA-256 was `9281821a17f99262f0924bedbb6f86777d89eab30f1ca8aaf396a423ab1ad391`. The independent type check, all 17 storage tests, and both complete native smoke suites passed.
- A separate native creation check opened the menu from the Explorer background, a folder, and a file. Both commands appeared in order and opened a focused naming dialog. The check created a root folder, a default `.md` file inside it, a sibling `.csv` file, and an empty sibling folder. Blank, path-like, and occupied names showed errors and returned focus to the name input. Cancel left the directory contents intact. A full restart showed both the files and the empty folder in Explorer.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-012 | Verified | Native menu, naming, location, error, cancel, immediate appearance, and restart checks passed. A file created without an extension used `.md`, and an explicit `.csv` extension was preserved. |
| T-017 | Verified | At light 800×600 and dark 520×600, the smoke verified a compact short bubble, wrapping of a multiline prompt with a long unbroken word, at least 4.5:1 text contrast, exact text selection, and space between text and Question options. The button remained aligned with the first line, the menu stayed within the viewport, and opening it left the bubble in place. Keyboard focus returned visibly on Escape and the existing raw request action worked. |

## Findings

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
