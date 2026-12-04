# Review · DeepSeek hosted protocols and media credential isolation

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent provider compatibility reviewer.
- Revision or build — Frozen source at `desktop/release/.review-2026-12-04-storage-protocol-media`. The 237-file `SOURCE-SHA256.txt` manifest has SHA-256 `DD39C58ED53618D43B7119B69784F0F05D161461CFC6B80AF5020590AE8EE045`.
- Authorized scope and task IDs — T-086, T-087 and T-089 from the [provider tasks](../../work/TASKS.md#deepseek-api-support). Recheck [Flash and media findings](2026-12-04-provider-media-account-review.md#findings) and [the Messages finding](2026-12-04-provider-messages-attachments-review.md#findings).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 build 26300.10075 x64, Bun 1.3.14, Electron 45.6.0. Native checks used disposable profiles and forests. Provider responses and browser navigation were simulated.

## Checks

- The combined gate passed typecheck, build, and 90 tests. Independent review verified the manifest digest and all 237 listed source hashes and repeated typecheck successfully.
- Thirty-two focused tests passed with 496 assertions. Fragmented Chat Completions SSE preserved terminal annotations, tool activity, titles, and usage. Responses recovered the terminal payload, and truncated streams and abandoned conversation attempts preserved retry behavior. The independent fixture confirmed that Flash retransmitted the signed `read_link` block unchanged. [Stream tests](../../../desktop/release/.review-2026-12-04-storage-protocol-media/src/providers/deepseek-sse.test.ts) · [Conversation recovery tests](../../../desktop/release/.review-2026-12-04-storage-protocol-media/src/research/conversation/forest-jobs.test.ts) · [Independent protocol fixture](../../../desktop/release/.review-2026-12-04-provider-evidence/recheck-hosted-and-files.test.ts)
- The native Messages smoke displayed the search query and fetched page activity, opened the original source through the citation, and restored that evidence after reopening. The transport checks covered the beta header, uploaded documents and images, an inline crop, Files listing and retrieval, multipart upload, and deletion. [Frozen native Messages check](../../../desktop/release/.review-2026-12-04-storage-protocol-media/scripts/deepseek-messages-smoke.mjs) · [Messages adapter tests](../../../desktop/release/.review-2026-12-04-storage-protocol-media/scripts/deepseek-messages.test.ts)
- Native media checks sent a saved crop through OCR, saved an ASR result as Markdown, and played both HTTP and WebSocket speech in Electron. A provider rejection surfaced an error. Held OCR and ASR pickers rejected a replaced credential without dispatch. A forest switch aborted an active speech request, and normal window close prompted for confirmation before aborting another. [Independent media fixture](../../../desktop/release/.review-2026-12-04-provider-evidence/recheck-media-native.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-086 | **Verified** | Hosted Flash requested SSE and retained terminal citations, activity, and the signature used by its follow-up. The frozen stream and generation suites covered model-specific Chat Completions and Responses, options and usage, and interrupted attempts. |
| T-087 | **Verified** | Messages hosted search and page updates appeared in the native workbench and persisted through reopening. A citation opened the original source. Stream and file fixtures verified document and image inputs, signed continuations, and all four Anthropic-compatible Files operations. |
| T-089 | **Verified** | Native and provider checks covered OCR, transcription saved in the forest, HTTP and WebSocket playback, provider failure, and cancellation. Credential changes during both file pickers prevented dispatch, and forest switching and window closure aborted active work. |

## Findings

- Closed the prior hosted Flash SSE finding after verifying terminal citations, activity, and signed continuation replay. [First review](2026-12-04-provider-media-account-review.md#findings)
- Closed the prior Messages hosted evidence finding after the native citation and reopen checks. [First Messages review](2026-12-04-provider-messages-attachments-review.md#findings)
- Closed the prior picker credential and media lifecycle findings after reproducing those actions on the recheck build. [First review](2026-12-04-provider-media-account-review.md#findings)
