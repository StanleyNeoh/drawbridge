# Review · Reader, discovery, and Settings

- Status — Finalized
- Date — 4 December 2026
- Revision — Desktop source SHA-256 `5ea5036c6004ed2e575ef0f90dee14252ddab9b483373ec8e5e690bfac7fd2f3` based on `98af9b696edcc9a1478268bbdac75265ee193391`. The digest covers sorted checkout-relative paths and SHA-256 values for 195 desktop files in the frozen source copy.
- Authorized scope — [T-052, T-056, and T-058 through T-064](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, 1920×1080 display at 100% scale. Native checks use disposable profiles and PDF and Markdown fixtures. Provider checks use the local mock or synthetic hosted transport.

## Checks

- The frozen source passed `bun run check`, `bun run build`, and all 55 Bun tests. The checkout passed `git diff --check`. Exact-input native checks passed for `--tab-overflow`, `--pdf-wheel`, `--discovery-smoke`, `--settings-pages`, and `--root-context`.
- The independent review confirmed the 195-file source digest and repeated all five native commands successfully using the exact frozen source build and disposable profiles. The discovery run measured a 1244 × 821 CSS pixel viewport at device pixel ratio 1 and verified the portable fixture manifest SHA-256 `88b56d917d6db168247f86474a40b2334544b376570ca8bf57ba3b3d6dfb840c`. The PDF wheel fixture SHA-256 was `c015ac048308fe46e9ef7ee8dcc20a901b5e4cb250c7eb946d4ad8296a914d02`. [Windows verification fixtures](../../../desktop/fixtures/windows/README.md#windows-verification-matrix)
- Window tab checks resize Explorer and PDF groups while docked and detached, check the conditional 8 px title fade and fixed controls, and exercise light and dark themes. The normal window round trip also exercises detached passages, tab ordering, and restoration. [Window smoke](../../../desktop/scripts/window-tabs-smoke.mjs)
- Reader checks exercise continuous scrolling and page turns in both directions at page-fit and tall zoom levels, Ctrl-wheel zoom, exact passage and image-region interactions, and restored reader state. [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- Discovery checks open Mind map and Search as shared Dockview tabs, preserve queries, filters, results and graph controls through docking and detaching, and open file, conversation, and saved passage targets. The test also verifies library moves. [Discovery smoke](../../../desktop/scripts/discovery-smoke.mjs)
- Settings checks exercise mouse and keyboard toolbar access, the shared tab group, editing and saving in both placements, provider-specific models and key controls, clearing and replacing a key through restart, and saving Local mock without credentials. [Settings smoke](../../../desktop/scripts/research-loop-smoke.mjs)
- Source Context checks confirm the four controls across node settings pages and apply new page windows to subsequent PDF-root and branch requests. Compatibility checks exercise saved PDF ranges, Markdown sections, and conversation history. [Context smoke](../../../desktop/scripts/research-loop-smoke.mjs), [Context tests](../../../desktop/src/research/context/source-context.test.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-052 | Verified | Narrow and wide docked and detached Explorer and PDF windows kept their titles clear of the controls. Overflowing PDF titles faded over 8 px at the right edge. Titles that fit had no fade in either theme. [Window smoke](../../../desktop/scripts/window-tabs-smoke.mjs) |
| T-056 | Verified | Scroll page crossed the boundary in both directions at 50% and 200%. Turn pages moved immediately at 50% and scrolled within the page at 200% until it reached the relevant boundary. Ctrl-wheel zoom worked in both modes. [PDF wheel smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-058 | Verified | Mind map joined a shared Dockview tab group. Filter, zoom, fit and navigation worked in docked and detached placements and after redocking. A detached canvas node opened the conversation, and relationship navigation opened the linked document. [Discovery smoke](../../../desktop/scripts/discovery-smoke.mjs) |
| T-059 | Verified | Search joined a shared tab group. Its query, scope, match type, unavailable-source filter and results survived the round trip. Results opened a document and a conversation and selected the exact Markdown excerpt and saved chat passage. [Discovery smoke](../../../desktop/scripts/discovery-smoke.mjs) |
| T-060 | Verified | The toolbar Settings button displayed an icon with the accessible name Settings. Enter and mouse click both opened its Dockview tab. [Settings smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-061 | Verified | Changing provider populated its model choices and showed a key field for DeepSeek. The saved provider and model restored on reopening. Local mock saved without a key. [Settings smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-062 | Verified | The clear icon exposed the Clear API key name and tooltip. Activating it emptied the saved credential in the disposable profile. Restart showed an empty key state and saving a replacement restored a Windows-encrypted credential. [Settings smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-063 | Verified | PDF, Markdown and Conversation settings showed All pages, Pages before, Pages after and Save in Source Context. The updated PDF page window applied to the next root follow-up and to a branch request, and it persisted on reopening. Each request reads the current forest settings. [Context smoke](../../../desktop/scripts/research-loop-smoke.mjs) |
| T-064 | Verified | Settings shared a group with a PDF and retained the selected section when detached and redocked. The test saved tool preferences while detached and a page window while docked, then checked both after restart. [Settings smoke](../../../desktop/scripts/research-loop-smoke.mjs) |

See the [review report guide](../../sections/deep-work/review-report.md).
