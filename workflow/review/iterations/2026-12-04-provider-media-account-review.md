# Review · DeepSeek account, generation, media, and writing

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer for account, OpenAI-compatible generation, media, and writing.
- Revision or build — `desktop/release/.review-2026-12-04-provider-protocols`. 236-file `SOURCE-SHA256.txt` SHA-256 `32FFEEADE5BE3C9300C830E6B14FF7CB274BF096F9F65A5A9871E918A36BC75C`.
- Authorized scope and task IDs — T-085, T-086, T-089, T-090 in the [task ledger](../../work/TASKS.md).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 build 26300.10075 x64, Bun 1.3.14, Electron 45.6.0. Provider requests use deterministic transports. The native fixture uses a disposable Windows profile and temporary forest.

## Checks

- Matched the source manifest digest and independently recomputed hashes for all 236 listed files. The frozen input passed TypeScript and the handoff build check.
- Nineteen focused tests passed with 402 assertions. The run covered account schema validation, hosted model compatibility, structured replies, safety refusals, media payloads, generated titles, saved conversation attempts, retry, and process interruption. Independent fixtures exercised actual SSE frames, including a truncated and a canceled stream. [Provider tests](../../../desktop/release/.review-2026-12-04-provider-protocols/scripts/model.test.ts) · [Account tests](../../../desktop/release/.review-2026-12-04-provider-protocols/scripts/model-account.test.ts) · [Media tests](../../../desktop/release/.review-2026-12-04-provider-protocols/scripts/model-media.test.ts) · [Conversation recovery tests](../../../desktop/release/.review-2026-12-04-provider-protocols/src/research/conversation/forest-jobs.test.ts) · [Independent protocol fixture](../../../desktop/release/.review-2026-12-04-provider-evidence/independent-provider-protocols.test.ts)
- Native Electron exercised account results during credential changes, transcription into the forest, playback of mocked HTTP and WebSocket WAV responses, the file picker credential crossover, and both beta writing modes. [Native fixture](../../../desktop/release/.review-2026-12-04-provider-protocols/scripts/independent-provider-native.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-085 | **Verified** | Settings displayed the configured account's balance, model name, input modalities, context window, and output limit. A held response from the old key did not replace the new account's details. Both endpoint requests and the malformed response checks passed. |
| T-086 | **Needs changes** | Ordinary Chat Completions and hosted Responses SSE retained final titles and supported usage. Truncation and cancellation produced no completed answer. Generation tests also exercised safety refusals, metadata permitted by the protocol, and durable retry. Hosted Flash uses Chat Completions without its supported streaming path. See F-001. |
| T-089 | **Needs changes** | Multipart OCR and ASR payloads passed focused fixtures. The native ASR result saved to Markdown, and both speech modes produced playable audio. A held file picker sent its selected audio under a different credential after an account switch. Media requests also escape the common cancellation lifecycle. See F-002 and F-003. |
| T-090 | **Verified** | The native Markdown Suggest action sent the surrounding text to the FIM endpoint and the document-end prefix to the chat prefix endpoint. Tab applied only the FIM suggestion. Escape dismissed the prefix suggestion and kept the accepted document intact. The provider rejected a canceled credential before offering a suggestion. |

## Findings

- F-001 · Medium · T-086. DeepSeek supports hosted Chat Completions streaming. The adapter sends `stream: false` for hosted Flash while its Chat SSE parser discards the final `server_tool_calls` and `annotations` fields. Add the hosted stream path and verify that a final Flash frame preserves web activity, citations, title, and usage. [Adapter](../../../desktop/release/.review-2026-12-04-provider-protocols/src/providers/deepseek.ts) · [SSE parser](../../../desktop/release/.review-2026-12-04-provider-protocols/src/providers/deepseek-sse.ts) · [DeepSeek Web Tools](https://api-docs.deepseek.com/guides/web_tools/)
- F-002 · High · T-089. The native fixture started an ASR selection under one credential, changed the configured key while the picker was pending, and observed the audio upload carrying the new account's key. Pin the credential before opening the picker and reject that selection if it changes. Rerun the picker scenario for ASR and OCR. [Media IPC](../../../desktop/release/.review-2026-12-04-provider-protocols/src/host/forest-ipc.cjs) · [Host credentials](../../../desktop/release/.review-2026-12-04-provider-protocols/src/host/model.ts)
- F-003 · Medium · T-089. The host tracks media requests separately from the requests checked or canceled on forest switching and shutdown. Include the media jobs in the common lifecycle and verify a held request cancels when switching forests or closing Drawbridge. [Media and lifecycle handlers](../../../desktop/release/.review-2026-12-04-provider-protocols/src/host/forest-ipc.cjs)
