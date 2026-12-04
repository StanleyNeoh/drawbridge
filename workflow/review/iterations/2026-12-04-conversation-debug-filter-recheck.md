# Review · Conversation Debug filter

- Status — Superseded
- Date — 4 December 2026
- Revision — Desktop source SHA-256 `6be380f4d359a0fc691a5445a80c9d62112cf135a46383374499dd0add181289` based on `98af9b696edcc9a1478268bbdac75265ee193391`. The digest covers sorted checkout-relative paths and SHA-256 values for 195 desktop files in the frozen source copy.
- Authorized scope — [T-057](../../work/TASKS.md#tasks). [Model calls prerequisite review](2026-12-04-conversation-controls-and-model-calls-recheck.md).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14. Native checks use disposable forests, profiles, and the local mock.

## Checks

- The conversation header places Debug between the source jump and bookmark actions. The native reader journey checks that group while navigating a saved anchored branch. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- Two simultaneous tabs independently select their conversation's request and label-generation call in the same Model calls panel. Closing and reopening one tab excludes its earlier calls, and a new follow-up appears while the inspector is open. The same run checks the top-level Debug menu, F11, and the bounded shared session history. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs)
- A replay of the test timed out while sending a follow-up with the detached inspector focused. The revised test drives that follow-up through the same host operation and checks the live inspector result.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |

See the [review report guide](../../sections/deep-work/review-report.md).
