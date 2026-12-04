# Review · Conversation controls and Model calls

- Status — Finalized
- Date — 4 December 2026
- Reviewer — Independent verification agent
- Revision — Desktop source SHA-256 `dcd98f962b1ba06481755515a16dd8b99c2bf55c55e2deb11dec98d1921fea3b` based on `98af9b696edcc9a1478268bbdac75265ee193391`. The digest covers sorted checkout-relative paths and SHA-256 values for 195 desktop files in the frozen source copy.
- Authorized scope — [T-051, T-053, T-054, and T-055](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14. Native checks used disposable forests and profiles, an 800 × 600 conversation window, standard display scaling, and a focused 125% JSON control run. Hosted requests used synthetic transport.

## Checks

- The implementer ran the build, typecheck, and all 55 Bun tests on the frozen source. The reviewer independently matched the source digest and the four current-review links and reran the typecheck and nine provider, contract, and text-viewer tests. All passed. The checkout passed `git diff --check`. [Provider tests](../../../desktop/scripts/model.test.ts)
- The independent reader journey saved a new name from the rename icon and checked the text label. The source icon differed from Detach panel and returned to the exact saved chat and PDF passages. The journey later stopped on a scan-fixture selector that expected the original question after the model generated the shorter label. That repeat-open scan check was outside this batch. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- **Inspect element** and F11 opened Chromium DevTools with Elements, Network, and Console. F11 also reached DevTools for a detached window. The same independent run verified call filtering, keyboard row and payload selection, oldest-call eviction at 100 entries, and Clear. The IPC review confirmed that these commands are restricted to trusted workbench requests. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs)
- The independent conversation and text viewer smokes passed on the frozen build. They verified icon tooltips and activation, exact captured request and response payloads, reuse of Model calls from conversation actions, copying JSON, detaching and docking, and reading historical captured and text-only replies after restarting. The chat replay also verified the exact branch source jump and portable record recovery. [Conversation smoke](../../../desktop/scripts/chat-smoke.mjs), [Text viewer smoke](../../../desktop/scripts/raw-text-smoke.mjs)
- A focused native check of the detached panel at 125% verified **Raw JSON**, **Structured JSON**, **Expand all**, **Collapse all**, and **Copy JSON source**. Each action showed an accessible name, an icon and a tooltip, and worked by mouse and Space. Both copy runs used an in-app clipboard sink and matched the raw payload. The supplemental 125% PDF setup stopped during scripted passage selection. The standard-scale reader and conversation runs supply the source-jump evidence. [Shared JSON viewer](../../../desktop/src/renderer/chat/raw-text.tsx)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-051 | Verified | The conversation title displayed as text. The right-aligned rename icon saved the new name. The distinct link icon took the reader back to the saved parent message and PDF passage. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-053 | Verified | All five JSON icon actions had accessible names and tooltips and worked with mouse and keyboard. Tree expansion, collapse, raw text and exact clipboard output matched expectations. [Conversation smoke](../../../desktop/scripts/chat-smoke.mjs) |
| T-054 | Verified | The header Debug menu and F11 opened Chromium DevTools with Elements, Network, and Console. F11 targeted the current main or detached window. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs) |
| T-055 | Verified | The dockable panel showed filtered time, initiator, and destination rows for hosted and mock calls, and the corresponding request and response details. Both raw actions reused it and selected the exact saved call. Historical captures and legacy text remained readable after restarting. The memory table evicted its oldest entry at 100 and emptied on Clear. [Debug smoke](../../../desktop/scripts/debug-smoke.mjs), [Text viewer smoke](../../../desktop/scripts/raw-text-smoke.mjs) |

See the [review report guide](../../sections/deep-work/review-report.md).
