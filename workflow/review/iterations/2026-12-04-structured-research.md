# Review · Structured research replies

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. Combined host build SHA-256 `4377ee586128b1d898d5169378f5076abf8f034b8452879a42fba2643cfc72cc`.
- Authorized scope and task IDs — [T-002](../../work/TASKS.md#tasks) only.
- Environment, fixtures, and coverage limits — Windows x64, Bun 1.3.14. Deterministic DeepSeek transport. The host owns context retrieval, citation resolution, and tool dispatch in the follow-up tasks.

## Checks

- The independent reviewer matched the prompt, provider, and bundled host hashes, then reran `bun install --frozen-lockfile --ignore-scripts`, `bun run check`, `bun run build`, and `bun test`. All commands passed, including 27 tests across six files. The rebuilt host hash matched the draft.
- [Transport tests](../../../desktop/scripts/model.test.ts) verified JSON mode, credential isolation, image redaction, accepted expansion, and rejection of blank, malformed, truncated, extra-field, unknown-tool, and invalid image-quote replies.
- [Schema and prompt](../../../desktop/src/research/prompts/research-reply.ts) SHA-256 `86ac9a98b4e0e264049debafa987fe6814f6dde23392a54a1cbbcac4d2a73029`. [API adapter](../../../desktop/src/providers/deepseek.ts) SHA-256 `9d726d0007169494b7e765ab1510cdeae27734a4401c535c0f0079aa3e2ff8cb`.
- Independent parser checks extracted the JSON Schema and validated the example from the prompt. They accepted both tool shapes, a chat quote, and a null quote for a supplied image. They rejected missing evidence, mixed reference kinds, model-supplied evidence IDs, null chat quotes, null quotes for unknown image IDs, a blank answer without calls, mixed expansion and cheatsheet calls, and reversed ranges. The [desktop package](../../../desktop/package.json) directly declares Zod at the [locked version](../../../desktop/bun.lock).

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-002 | Verified | One strict Zod definition supplies the inferred types, generated prompt schema, and parser. DeepSeek structured calls use JSON mode, and the adapter rejects invalid output before returning a completed research reply. The shared prompts, example, both tool shapes, and image-only null quotes passed the checks above. |

## Findings

- The scope stops at the validated provider reply. The [chat job](../../../desktop/src/research/conversation/forest-jobs.ts) still consumes the plain `text` and legacy `citations` fields. The context and tool integration must consume expansion in T-003 and cheatsheet creation in T-006. Precise local citations and persistence belong to T-004. Combined job behavior remains to be checked in those reviews.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
