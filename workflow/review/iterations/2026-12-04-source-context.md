# Review · Anchored source context

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. Host build SHA-256 `db3b5fc171501869cd18e3b23c2e09af6522580f5153be8c7ce874b0d575b772`.
- Authorized scope and task IDs — [T-003](../../work/TASKS.md#tasks) only.
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Bun 1.3.14. The PDF reader, anchored Markdown, and nested branches use public fixtures and deterministic model responses.

## Checks

- The implementer ran `bun run check`, `bun run build`, and `bun test` with 30 passing tests. The independent reviewer matched the host build hash, reran `bun run check`, and reran the 12 tests in the context, conversation job, and transport suites. All 12 passed.
- [Context tests](../../../desktop/src/research/context/source-context.test.ts) exercised full PDF pages, preserved line boundaries and text offsets, a Markdown section surrounding the selection, valid expansion with reuse, and unavailable range reporting. [Job tests](../../../desktop/src/research/conversation/forest-jobs.test.ts) checked ancestor role and order, stable branch anchor, and source exclusions.
- [DeepSeek adapter](../../../desktop/src/providers/deepseek.ts) sends request-local source IDs and locations in a separate JSON context message. [Conversation job](../../../desktop/src/research/conversation/forest-jobs.ts) supplies ancestor references and loads available previously cited file passages for branches.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-003 | Needs changes | The standard context, expansion, and ancestor cases passed. Independent checks found an unbounded Markdown excerpt, silent loss of valid PDF expansion pages, and reuse of a non-root source under an explicit denial. Fix and rerun F-001 through F-003 on the revised build. |

## Findings

- F-001 · Medium. A selected 12,000-character passage after a 2,200-character prelude sent 13,615 characters and omitted the enclosing heading. The seed context must keep its excerpt bound while providing the heading and marking the supplied portion of the selection. Rerun the long-section and long-selection cases. [Markdown excerpt construction](../../../desktop/src/research/context/source-context.ts)
- F-002 · Medium. A 15-page PDF accepted one initial page and expanded through page 12. A subsequent valid request for pages 13–14 supplied neither page and added no skipped entry. Align the retrieval cap with the expansion scope and report unavailable pages. Rerun a sequence that crosses the cap. [PDF retrieval](../../../desktop/src/research/context/source-context.ts) · [Expansion gate](../../../desktop/src/research/conversation/forest-jobs.ts)
- F-003 · High. A branch on an earlier answer cited a non-root Markdown file. With `otherResources: deny`, the request still sent that file under `source-2`. Apply the effective forest and tree permissions to both reused passages and follow-up expansion. Rerun a branch after revoking access and verify that its earlier answer remains in history while the denied file stays out of the provider payload. [Branch source retrieval](../../../desktop/src/research/conversation/forest-jobs.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
