# Review · Conversation Debug filter

- Status — Finalized
- Date — 4 December 2026
- Reviewer — Independent verification agent
- Revision — Desktop source SHA-256 `c6256132170b803bba1c2a16dbfa6e7f9474b44c7c03a5ec44ae97c14449eba2` based on `98af9b696edcc9a1478268bbdac75265ee193391`. The digest covers sorted checkout-relative paths and SHA-256 values for 195 desktop files in the frozen source copy.
- Authorized scope — [T-057](../../work/TASKS.md#tasks). [Model calls prerequisite review](2026-12-04-conversation-controls-and-model-calls-recheck.md).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14. Native checks use disposable forests, profiles, and the local mock.

## Checks

- The implementer ran the build, typecheck, all 55 Bun tests, and native Debug smoke against the frozen source. The reviewer independently matched the source digest and the current-review link, confirmed T-055's completed prerequisite, and reran the typecheck and native Debug smoke. All passed. The checkout passed `git diff --check`.
- The independent native reader replay verified the visible header actions in order as **Jump to anchored source**, **Debug**, **Bookmark conversation**, and **Rename conversation**. The branch source jump passed. The frozen copy skipped the optional published-paper chapter because its pinned PDF was absent. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- Two simultaneous tabs independently showed their conversation's reply and completed label-generation calls in the same Model calls panel. The observed call IDs matched each conversation's history. Closing and reopening the first tab excluded its earlier calls. A new follow-up appeared while its scoped inspector was open. The same run checked the top-level Debug menu, F11, and bounded shared session history. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs)
- The code filters by conversation ID and opening time. The initial draft or passage action supplies the opening time when the new conversation's label request starts before the saved tab exists. The help page describes the same opening-time behavior. [Workbench](../../../desktop/src/renderer/workbench/real.ts), [Model calls](../../../desktop/src/renderer/chat/model-calls.tsx), [Desktop help](../../../desktop/README.md#research-in-a-forest)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-057 | Verified | Debug appeared between the anchored-source and bookmark actions. It opened the shared Model calls panel by mouse and keyboard, isolated two concurrent tabs by conversation ID, and included both generated-label calls. Reopening a tab excluded its earlier rows and showed the new follow-up live. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs), [Debug smoke](../../../desktop/scripts/debug-smoke.mjs) |

See the [review report guide](../../sections/deep-work/review-report.md).
