# Review · DeepSeek API coverage inventory

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer.
- Revision or build — Baseline `566aafbd993404fa97a7c64d7d629dac42b1b3fe`. Reviewed inventory SHA-256 `3558BBDA8CE73DFD1C9E25CD00D6D39FBD70B8DB1FEA19C6A3F90E8DE183719B`. API research SHA-256 `B3BAD48E6FB6C7D80E6D2E53C8BAF1C8A02F2F0BB62F84003ADD9EC2AD698293`. Both hashes matched the handoff.
- Authorized scope and task IDs — DeepSeek API coverage inventory, [T-069](../../work/TASKS.md#deepseek-api-support).
- Environment, fixtures, and coverage limits — Source and deterministic provider tests. The [API research](../../../brainstorm/deepseek-files-table-research.md) identifies the documented endpoint families and capabilities.

## Checks

| DeepSeek capability | Coverage at intake | Milestone and Drawbridge workflow |
| --- | --- | --- |
| Chat Completions | Used for conversation, title generation, Markdown suggestions, clarification, image evidence, and hosted tools. Requests are non-streaming. | Generation parity. Continue using the current conversation and Markdown entry points, and verify streaming and applicable thinking and tool options. |
| Responses | Used for hosted research on the supported model. | Generation parity. Add applicable general conversation and tool coverage to the existing provider workflows. |
| Anthropic Messages | No adapter found. | Generation parity. Route supported conversations through an Anthropic-compatible adapter and preserve the same conversation and citation behavior. |
| Files and file references | No management client at intake. Existing PDF crops are sent inline. | File milestone. T-071 and T-072 provide upload, list, retrieve, and delete from Model files. T-074 adds a conversation attachment and handles stale remote references. |
| Model discovery and balance | Model choices are static. No balance request found. | Account milestone. Turn supported model metadata into settings capabilities and show balance in model settings. |
| Hosted web tools and citations | Implemented in the provider's hosted research path. | Generation parity. Continue verifying model-specific routing and citations. |
| Standalone Search and Fetch | No standalone transport found. | Research tools milestone. Expose explicit Search and Fetch through permitted research actions and retain provenance. |
| Standalone OCR | PDF text and managed region crops are supported. No standalone OCR transport found. | Document and media milestone. Expose recognition as an image or PDF region operation. |
| Standalone ASR and TTS | No transports found. | Document and media milestone. Define transcription and speech actions and how their results link to the forest. |
| Beta FIM and prefix completion | Markdown continuation uses an ordinary Chat Completions request. No beta endpoint use found. | Writing milestone. Map FIM to the Markdown cursor and prefix completion to the explicitly selected completion workflow. |

Current code was checked against the [provider adapter](../../../desktop/src/providers/deepseek.ts), [host model configuration](../../../desktop/src/host/model.ts), [hosted tools](../../../desktop/src/providers/deepseek-web.ts), and [provider tests](../../../desktop/scripts/model.test.ts). Supporting an endpoint means exercising a Drawbridge entry point, validating its protocol and model capabilities, and handling failures and cancellation. This inventory does not claim that the planned milestones are implemented.

The reviewer inspected the pinned baseline with `git show` and `git grep`. The adapter uses non-streaming Chat Completions and selects Responses for hosted Pro research. The baseline model tests assert both hosted routes and native annotations using deterministic transports. Generation, Files, account, Search and Fetch, OCR, speech, and beta completion families were cross-checked against the primary reference. Review was limited to the inventory and baseline source. No provider calls were made. [Chatbot protocol map](https://api-docs.deepseek.com/guides/build_a_chatbot/) · [Files](https://api-docs.deepseek.com/guides/files_api/) · [Models](https://api-docs.deepseek.com/api/list-models/) · [Balance](https://api-docs.deepseek.com/api/get-user-balance/) · [Search and Fetch](https://api-docs.deepseek.com/guides/search/) · [OCR](https://api-docs.deepseek.com/guides/ocr/) · [Speech recognition](https://api-docs.deepseek.com/guides/asr/) · [Speech synthesis](https://api-docs.deepseek.com/guides/tts/) · [FIM](https://api-docs.deepseek.com/api/create-completion/)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-069 | Needs changes | The named API families and baseline protocol routing are covered. Several major capabilities documented in the linked research have no baseline assessment or milestone mapping. Apply the findings and rerun inventory review. |

## Findings

- The generation rows omit the provider's native title response, the model content safety request and refusal response, and the user metadata marker. Baseline `generateLabel` prompts for a title through a separate request. It does not exercise the provider's native title field. Add each capability with its baseline coverage, shared entry point, and milestone. Also record context caching and usage visibility as generation capabilities and state how the existing calls view can surface them. [DeepSeek chatbot features](https://api-docs.deepseek.com/guides/build_a_chatbot/) · [Chat Completions request and response fields](https://api-docs.deepseek.com/api/create-chat-completion/)
- The Files row covers the four management operations and a conversation attachment, while the reference also documents Anthropic-compatible Files routes with different request requirements. Record whether the alternate transport shares Model files and where to verify compatibility. Distinguish HTTP and WebSocket speech synthesis in the milestone scope. [Anthropic-compatible Files](https://api-docs.deepseek.com/guides/files_api/#anthropic-compatible-files-api) · [Text to Speech transport modes](https://api-docs.deepseek.com/guides/tts/)
