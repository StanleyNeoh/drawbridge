# Review · Explicit Responses and hosted image search

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer.
- Revision or build — Frozen source at `desktop/release/.review-2026-12-04-deepseek-modes`. The 240-file source manifest has SHA-256 `2A57A14E31928C2F76B6FA8E126E926B8929949EC726DCB7AD8F552B8B20B023`.
- Authorized scope and task IDs — T-091 and T-092 from the [DeepSeek API tasks](../../work/TASKS.md#deepseek-api-support).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 build 26300.10075 x64, Bun 1.3.14, Electron 45.6.0. Provider calls and external navigation used fixtures in disposable desktop profiles.

## Checks

- The exact frozen source passed typecheck, build, and all 93 tests. The explicit Responses tests cover persisted routing, Flash text and image-file request blocks, cropped image input, request inspection redaction, native citations, signed history, and cancellation on protocol change. [Protocol tests](../../../desktop/scripts/deepseek-responses.test.ts)
- The exact-source native Responses check activated the setting, confirmed the streamed Flash wire route and hosted tool declarations, navigated to a native citation, and reopened the persisted protocol, title and Activity. [Native Responses check](../../../desktop/scripts/deepseek-responses-smoke.mjs)
- The exact-source native Messages check rendered distinct image-search activity alongside text search, opened the recorded image address, and reproduced the saved action after restart. A fixture with a file-scheme address produced no open control. [Native Messages and image search check](../../../desktop/scripts/deepseek-messages-smoke.mjs)
- The implementer's exact-input Model files and forest-node native smoke runs passed as combined regressions.
- Independent verification matched the manifest and all 240 listed source hashes, reran typecheck and build, and passed 20 focused tests with 390 assertions. The independent native Responses and Messages smoke commands each exited 0. Settings kept the selected Responses protocol after reopen, and keyboard citation activation reached the expected saved URL.
- The independent image-address fixture also verified keyboard focus and Enter activation before and after reopening. The host rejected file-scheme, credentialed, and unrecorded HTTPS links, including the recorded article URL when supplied as an image address. A rejected request never reached the intercepted browser opener. [Independent address fixture](../../../desktop/release/.review-2026-12-04-deepseek-modes/.native-independent-modes/image-address-supplemental.mjs)
- In a supplemental native Responses run, keyboard activation of the Model calls row opened the Responses detail panel and showed the fixture's 15 input and 10 output tokens. Both supplemental native commands exited 0. [Independent usage fixture](../../../desktop/release/.review-2026-12-04-deepseek-modes/.native-independent-modes/responses-usage-supplemental.mjs)
- DeepSeek's documented image and uploaded-document input shapes, and hosted image-search result fields, agree with the deterministic fixtures. [Responses image input](https://api-docs.deepseek.com/guides/responses_api/#image-input) · [Uploaded document input](https://api-docs.deepseek.com/guides/document_parsing/#step-2-reference-a-document-in-chat) · [Hosted image search](https://api-docs.deepseek.com/guides/web_tools/#image-search)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-091 | Verified | Selecting OpenAI Responses in Settings changed Flash routing and persisted on reopen. Wire tests covered streaming standard and hosted generation, cropped image and uploaded file blocks, title, signed history, and cancellation on protocol change. The default protocol route still passed. Native checks opened saved citations and displayed input and output usage from Model calls. |
| T-092 | Verified | Hosted Activity distinguished image search from text search and reopened the recorded image after restart. The image action received keyboard focus, opened the exact recorded address, and rejected invalid or unrecorded addresses before calling the external browser. |

## Findings

No findings for this scope. Provider and browser operations were verified with deterministic fixtures.
