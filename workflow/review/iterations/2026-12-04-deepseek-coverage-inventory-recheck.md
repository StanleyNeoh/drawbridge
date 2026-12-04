# Review · DeepSeek API coverage inventory recheck

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer.
- Revision or build — Intake baseline `566aafbd993404fa97a7c64d7d629dac42b1b3fe`, [first review](2026-12-04-deepseek-coverage-inventory.md), and the additions below. The submitted recheck input matched SHA-256 `98A728327222C85ED47210ECE4322B9F6E5D30282867B8EB46200E51D222755A`.
- Authorized scope and task IDs — [T-069](../../work/TASKS.md#deepseek-api-support).
- Environment, fixtures, and coverage limits — Baseline source, deterministic provider tests, and [documented API coverage](../../../brainstorm/deepseek-files-table-research.md).

## Checks

The first report's coverage table remains the inventory for the endpoint families. These rows specify the additional major capabilities from its finding.

| Capability | Coverage at intake | Milestone and Drawbridge workflow |
| --- | --- | --- |
| Native title generation | The host generates conversation labels using a prompt. | Generation parity. Map the provider `title` capability to generated labels and preserve manual overrides. |
| Provider content safety and refusal | Handling is limited to existing HTTP and provider response failures. | Generation parity. Request provider `safety_check` where applicable and surface supported refusal or filtering results in the conversation and Model calls. |
| Provider user metadata | Model calls have local context; requests lack a provider user marker. | Generation parity. Decide whether to send a pseudonymous marker and document its lifetime. Keep it distinct from local forest IDs and account credentials. |
| Caching and usage | Provider captures can retain usage in raw responses. No unified usage view at intake. | Account and generation parity. Preserve documented usage and cache accounting by protocol and expose it in Model calls. |
| Anthropic-compatible Files | No Files adapter at intake. | Files and generation parity. Share the Model files workflow, use the documented API-family wire format and beta header, then test remote file references in Messages. |
| HTTP and WebSocket speech synthesis | No speech transports at intake. | Document and media. Play generated speech from a reader or conversation, with the supported HTTP and streaming modes, cancellation, and visible playback failures. |

Sources for the documented capabilities are linked in the [research note](../../../brainstorm/deepseek-files-table-research.md). Baseline evidence remains in the [first review](2026-12-04-deepseek-coverage-inventory.md).

The recheck confirmed that the native title is returned with the answer, content safety can return a refusal, cache usage is returned by the provider, the Anthropic family requires the documented Files beta header, and speech synthesis supports HTTP and WebSocket. The documented user metadata marker is a per-turn `latest_reminder` message carrying date, platform, language, and optional location on supported protocols. Carry that capability into the conversation workflow and keep it distinct from any optional pseudonymous user identifier decision. [Conversation title](https://api-docs.deepseek.com/guides/conversation_title/) · [Chatbot feature map](https://api-docs.deepseek.com/guides/build_a_chatbot/) · [User Metadata Marker](https://api-docs.deepseek.com/guides/latest_reminder/) · [Cache usage](https://api-docs.deepseek.com/guides/kv_cache/) · [Files](https://api-docs.deepseek.com/guides/files_api/#anthropic-compatible-files-api) · [Speech synthesis](https://api-docs.deepseek.com/guides/tts/)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-069 | Verified | The original coverage table and the additions map the documented API families and major capabilities to pinned baseline code and tests, known gaps, shared or visible workflows, and rollout milestones. No provider execution was needed for this inventory. |

## Findings

- The first review's coverage gaps are resolved by the added mappings and the protocol details checked above. Carry the resulting work through T-083 and its implementation tasks.
