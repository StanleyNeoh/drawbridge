# Review · Conversation controls and Model calls

- Status — Superseded
- Date — 4 December 2026
- Revision — Desktop source SHA-256 `011687a7c9c203dbd45113f3e2b9b0b56120b472e074c318ccd0005e76fdee4b` based on `98af9b696edcc9a1478268bbdac75265ee193391`. The digest covers the sorted checkout-relative paths and SHA-256 values of 195 desktop files in the frozen source copy used for this batch.
- Authorized scope — [T-051, T-053, T-054, and T-055](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14. Native checks use disposable forests and profiles. Hosted requests use synthetic transport.

## Checks

- Type checking and build passed on the frozen source. `git diff --check` passed on the checkout at handoff.
- The reader journey saved a new name from the rename icon and confirmed the header label is text. The source action used a distinct icon and reopened the exact saved chat and PDF passages. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- **Inspect element** and F11 opened Chromium DevTools with Elements, Network, and Console. F11 also reached DevTools for a detached window. Model calls showed a filterable request list, keyboard row and payload selection, a 100-entry limit and oldest-call eviction, and Clear. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs)
- The conversation and text viewer smokes cover icon tooltips and keyboard activation, raw request and response payloads, reuse of the Model calls panel, copied JSON, detaching and docking, and captured and legacy replies reopened from disk. [Conversation smoke](../../../desktop/scripts/chat-smoke.mjs), [Text viewer smoke](../../../desktop/scripts/raw-text-smoke.mjs)
- The frozen conversation check timed out after an asynchronous JSON tree expansion. The updated test selects the message nodes by their labels and waits for them to appear before it continues. A new batch will use the revised input.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |

See the [review report guide](../../sections/deep-work/review-report.md).
