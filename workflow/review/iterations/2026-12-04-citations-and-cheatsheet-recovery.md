# Review · Citation resolution, hosted search, and cheatsheet recovery

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — `1e7cb8f8c635cb787940667cb08676a2bf456f5a` with working-tree changes. [Frozen review input](../../../desktop/release/.review-2026-12-04-7dc33cc0/) has host SHA-256 `7dc33cc04648c9ae1d183e82825c15f420bf69fd45016f2837fb425567d3b8db` and renderer SHA-256 `b8e6ec7beecc5584f364ed811dca168ca9be336403d33f3cec6c42b9f07cf5a2`.
- Authorized scope and task IDs — [T-004, T-005, and T-006](../../work/TASKS.md#tasks). T-006 rechecks the [earlier interruption finding](2026-12-04-cheatsheets-and-chat-index.md).
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Bun 1.3.14 and Electron 45.6.0. Live verification used one public-documentation request per configured DeepSeek model with the user's explicit permission. Other integration checks use deterministic model responses.

## Checks

- `bun run check`, `bun run build`, and `bun test scripts src` passed, with 36 tests.
- [Citation tests](../../../desktop/src/research/context/citations.test.ts) cover precise Markdown, PDF, and chat ranges, reusing one evidence ID across claims, one claim citing several sources, repeated-quote clarification, and saved excerpts for invalid, unknown, or null clarification results. The [job](../../../desktop/src/research/conversation/forest-jobs.ts) rereads each cited resource once to verify its saved revision.
- [Transport tests](../../../desktop/scripts/model.test.ts) cover both configured DeepSeek endpoints, supported tool and response formats, Unicode annotation offsets, and URL-only sources. The [hosted research test](../../../desktop/src/research/context/source-context.test.ts) persists queries, search hits, opened pages and citations separately without a permission prompt. [Open website handler](../../../desktop/src/host/forest-ipc.cjs) opens the stored HTTP or HTTPS URL. [DeepSeek Web Tools](https://api-docs.deepseek.com/guides/web_tools/) · [DeepSeek Responses API](https://api-docs.deepseek.com/guides/responses_api/#tools)
- Live Flash `/chat/completions` returned HTTP 200, one search, one opened page, and one citation. Live V4 Pro `/responses` returned HTTP 200 and two searches. That V4 Pro response contained no opened-page or citation annotations. The fixture covers the annotation path for V4 Pro.
- [Recovery test](../../../desktop/src/store/forest-store.test.ts) opens a forest interrupted after cheatsheet publication and verifies the original attempt completes with the stable resource ID, backlink, and index state. The normal, canceled, occupied-path, and portability checks still pass in [discovery tests](../../../desktop/src/research/discovery/discovery.test.ts).
- The independent reviewer matched both frozen build hashes and reran all 36 tests. A [host integration fixture](../../../desktop/release/review-7dc33cc0-citations-and-publication.ts) verified the citation clarification wire request, the saved range for the selected repeated match, focus-marker mapping, fallback for an unknown candidate ID, and a file revision changed while the provider was responding.
- The [independent native fixture](../../../desktop/release/review-7dc33cc0-native.mjs) confirmed that **Open website** passed the exact stored Python documentation URL to Electron. It also showed one search hit and one opened page as separate activity entries and displayed both the quote and the section with DeepSeek attribution. The fixture intercepts the external-open call. No additional provider calls ran.
- The frozen build passed the native [discovery smoke](../../../desktop/release/.review-2026-12-04-7dc33cc0/scripts/discovery-smoke.mjs), including **Open cheatsheet**, the source-chat backlink, and the reopened forest. The host integration fixture also recovered when a one-time failure interrupted the chat write after file publication.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-004 | Verified | The frozen citation suites and independent host fixture verified exact saved ranges and evidence IDs for PDF, Markdown, and chat, strict repeated-quote clarification, and saved excerpts when the location is unavailable. |
| T-005 | Verified | Both configured endpoint and response-format combinations passed. Deterministic and live metadata covered search, page activity, and citation parsing within the stated live limits. The native control used the exact stored URL beyond Wikipedia. |
| T-006 | Needs changes | The previous post-publication chat-write failure now recovers. The failed-save criterion still fails when the destination file cannot be published after the journal is written. Fix and rerun F-001. |

## Findings

- F-001 · High, T-006. A persistent `EACCES` at the destination Markdown write after journal creation left the attempt running and the target unpublished. The replay guard blocked the failed-status write, forest refresh, and reopening under the same access condition. Roll back the pending publication when the target did not commit, then persist the failed status. Preserve the recovery path once the file has committed. Rerun both failure modes with the [fault-injection fixture](../../../desktop/release/review-7dc33cc0-citations-and-publication.ts). [Publication and replay](../../../desktop/src/store/forest-store.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
