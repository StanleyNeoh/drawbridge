# Review · DeepSeek file attachments and Anthropic protocol

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent provider compatibility reviewer.
- Revision or build — `desktop/release/.review-2026-12-04-provider-protocols`. 236-file `SOURCE-SHA256.txt` SHA-256 `32FFEEADE5BE3C9300C830E6B14FF7CB274BF096F9F65A5A9871E918A36BC75C`.
- Authorized scope and task IDs — T-074, T-087 in the [task ledger](../../work/TASKS.md).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 build 26300.10075 x64, Bun 1.3.14, Electron 45.6.0. Native Electron used a 1100 × 700 window, disposable forests and profile, and deterministic provider responses.

## Checks

- The manifest hash and all 236 individual file hashes matched. The independent typecheck included the manifest's TypeScript source and scripts and passed. The build was supplied with the frozen input.
- `bun test scripts/deepseek-messages.test.ts scripts/model-files.test.ts` passed 6 tests. The tests covered Flash file blocks and portable storage, input and credential handling, the Files beta header for a Messages document attachment, a complete Messages stream, and Anthropic Files list, retrieve, and deletion normalization. [Messages tests](../../../desktop/scripts/deepseek-messages.test.ts) · [Files tests](../../../desktop/scripts/model-files.test.ts)
- The native run opened Model files, used the keyboard to enter the composer attachment picker, and sent the selected file ID in an OpenAI-compatible Flash request. The attachment badge appeared on the saved question. The copied forest preserved the badge and ID, and its next question reused that document over Anthropic-compatible Files and Messages. Expired metadata and an account-specific 404 each produced the saved unavailable message before any answer request. With Pro selected, the picker explained the Flash requirement. [Frozen native check](../../../desktop/release/.review-2026-12-04-provider-protocols/review-native-attachments.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-074 | Verified | The native run exercised explicit selection, the Flash wire block, the saved message badge, and portability. Expiration and the provider's unavailable file response blocked dispatch. Switching to an unsupported model showed the Flash requirement. |
| T-087 | Needs changes | Native protocol selection, Anthropic Files lookup, document input, and streamed text passed. The frozen Messages request omitted hosted tools with web research enabled, and the stream adapter discarded tool activity and native citations. See F-001. |

## Findings

- F-001 · High · T-087. A Messages conversation with web research enabled should send supported hosted tool declarations and map tool updates and citations into Drawbridge's research activity and evidence. The native captured Messages request had no `tools`. The host disables hosted research for this protocol. The adapter consumes text deltas and returns an empty native citation list. Reopen T-087 to exercise the supported wire tool declarations, streamed results and `citations_delta` events, and a citation jump in the native workbench. [Host routing](../../../desktop/release/.review-2026-12-04-provider-protocols/src/host/model.ts#L189) · [Frozen Messages adapter](../../../desktop/release/.review-2026-12-04-provider-protocols/src/providers/deepseek-messages.ts#L80) · [DeepSeek Messages web streaming](https://api-docs.deepseek.com/guides/web_tools/#streaming)
