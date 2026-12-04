# Review · Model files, shared tables, and conversation storage

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer.
- Revision or build — Frozen source at `desktop/release/.review-2026-12-04-files-and-chat`. The 208-file `SOURCE-SHA256.txt` manifest has SHA-256 `456C8E8F169CCABCA5A48FB70BDCDEB35A089B425C22655BB2489A1FD1E01523`.
- Authorized scope and task IDs — [T-070 through T-073](../../work/TASKS.md#deepseek-api-support) and [T-084](../../work/TASKS.md#forest-storage-restructure). The shared table and transport are prerequisites for the two views.
- Environment, fixtures, and coverage limits — Windows x64 build 26300, Bun 1.3.14, Electron 45.6.0. Native Playwright runs used disposable profiles with workspace-local temporary directories. Files verification used deterministic transport and picker fixtures.

## Checks

- The frozen input passed `bun run check`, `bun run build`, and all 61 tests, including conversation migration and copy, index rebuild after damage, and Files transport with credential changes. The frozen native Debug run reached its success checkpoints for shared table search, column filters, sorting, pagination, right-side details, and conversation-specific call history.
- A native Model files run from the renderer and transport changes verified account state, cursor pages, details, deletion confirmation, upload options, and stale credential handling. Verify this again on the frozen input. [Model files smoke](../../../desktop/release/.review-2026-12-04-files-and-chat/scripts/model-files-smoke.mjs)
- The independent reviewer matched the manifest hash and all 208 listed source hashes, then reran `bun run check`, `bun run build`, and `bun test`. All 61 tests passed with 0 failures.
- The independent native Debug smoke reached its final success checkpoints on the frozen code. It covered Views and conversation Debug, focusable row actions, global and column filtering, sorting and pagination, side docking, raw and structured JSON, clearing history, and calls arriving while conversation Debug was open. The reviewer stopped the command after the Electron shutdown phase stalled following the final assertions. [Debug smoke](../../../desktop/release/.review-2026-12-04-files-and-chat/scripts/debug-smoke.mjs)
- The standalone native Model files smoke exited 0 on the frozen code. An extended run at 800 × 600 also exited 0. It checked Tab and Space operation of filters, ascending filename sorting across provider pages, a partial-list error retaining fetched results, a 404 detail state with deletion disabled, and an empty account. [Model files smoke](../../../desktop/release/.review-2026-12-04-files-and-chat/scripts/model-files-smoke.mjs) · [Independent extended fixture](../../../desktop/release/.review-2026-12-04-files-and-chat/.native-review-temp/model-files-supplemental.mjs)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-070 | Needs changes | TanStack React Table 9.3.1 is pinned. Shared search, filters, sorting, pagination, stable row actions and narrow keyboard operation passed. The shared implementation does not define rendering support for several required opt-in behaviors and the fuzzy search and virtualization evaluation is missing. See the finding. |
| T-071 | Verified | The deterministic host tests exercised all four operations, cursor validation, credential invalidation during requests and file selection, validation and mapped errors. The native picker fixture inspected multipart part order, bytes, purpose, and expiration. No live provider call was required by the criterion. [Transport tests](../../../desktop/release/.review-2026-12-04-files-and-chat/scripts/model-files.test.ts) |
| T-072 | Verified | The independent native runs exercised Views, list metadata, delayed and partial cursor pages, cross-page search and sorting, native selection and upload, side-docked refreshed metadata, deletion confirmation and refresh, account change, missing credentials, empty results, and a deleted or expired file. |
| T-073 | Verified | The independent native Debug assertions showed the Views table and isolated conversation Debug scope, new calls after reopening, correct row selection after sorting and filtering, side-docked details, payload formats, and cleared history. The remaining process wait was after the final behavior assertions. |
| T-084 | Verified | The store tests opened a legacy fixture and compared each migrated conversation byte-for-byte, copied and reopened the forest with identical summaries, rebuilt a corrupt index, picked up an external record edit, and exercised pending chat creation, move, deletion, and cheatsheet recovery. [Store tests](../../../desktop/release/.review-2026-12-04-files-and-chat/src/store/forest-store.test.ts) |

## Findings

- T-070 · The shared component registers TanStack stock features and passes the table to a `controls` callback. The renderer draws `getRowModel().rows` and flat visible cells. It does not render pinned row sections, pinned column positions, configured sizes, cell selection state, or cell-spanning geometry. A consumer can set those TanStack states without obtaining the corresponding behavior from the shared table. Define the opt-in rendering contract for the stated capabilities and document or test the supported extension points. Record the separate fuzzy search and virtual scrolling evaluation and rerun the shared table checks. [Shared table](../../../desktop/release/.review-2026-12-04-files-and-chat/src/renderer/table/data-table.tsx)
