# Review · Workbench controls and hosted research

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision or build — Base commit `6755803dbf1f9aa2817ac59737dc1ddde6037eba` and desktop working-tree snapshot SHA-256 `d76b52de74bcbdc541dd0e73dd8b36eb7727f09dc45a6a72c275f36b67138627` (55 changed or untracked file paths). The snapshot hashes lines of repository-relative path, one space, and uppercase file SHA-256, sorted by path and joined by LF without a final newline.
- Build hashes — `dist/main.js` `0378028cab2542eb635a980bd4924ad3f8d312140866e06101ed578c1719524d`, `dist/main.css` `ea1dccfba256ba16c4d7b28c269976648f7caf5bfdbc1c380e0658b6f9dba1ae`, `dist/assistant-ui.css` `0968a05e9cea0504f70b3363a34690004be3835986860c6029c6441af72eabbe`, `host-dist/forest-services.cjs` `dcf75026a2f6c08ac1764a03b689cc691057f9fafb61e569b120b13ac8ff0f43`.
- Authorized scope and task IDs — [T-018–T-030](../../work/TASKS.md#tasks).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 build 26300.10075 x64, Electron 45.6.0, and Bun 1.3.14. Native Electron ran from ordinary PowerShell with disposable profiles and local fixtures at 520, 800, and 1100 pixel widths, with light and dark settings and a 1.5 DPR workbench run. Provider checks used synthetic Flash and V4 Pro responses. Live DeepSeek and packaged installation are outside this verification.

## Checks

- `bun run build`, `bun run check`, `bun test` (43 passed), and `git diff --check` passed.
- T-018, T-023, T-024, T-028, T-029, and T-030. The native [chat smoke](../../../desktop/scripts/chat-smoke.mjs) passed dismissing a background completion notification from the keyboard, displaying the hover/focus label, moving and resizing Raw request, expanding and collapsing the JSON tree, closing from the top-right icon and Escape, selecting the labeled hosted round, and jumping to the parent passage after reopening.
- T-019, T-020, T-021, and T-029. The native [citation smoke](../../../desktop/scripts/research-tools-smoke.mjs) verified direct Markdown, chat and web routing, web URL hover and keyboard activation, moving and resizing a multiple-evidence table, row navigation, stale excerpts, absent Sources/pin controls and Original excerpt, and status and result layout in a narrow dark pane. The [PDF smoke](../../../desktop/scripts/research-smoke.mjs) verified exact passage and image-region pulses with open and closed source tabs.
- T-022, T-027, and T-028. [Provider tests](../../../desktop/scripts/model.test.ts) checked both endpoints, the shared focus instructions, embedded schema, malformed replies and unsupported tools, native annotation offsets, hosted follow-up payloads, and snapshot purposes. [Research tests](../../../desktop/src/research/context/source-context.test.ts) checked local context expansion and mixed citations. [Citation tests](../../../desktop/src/research/context/citations.test.ts) checked one optional batched ambiguity resolution and its validated targets.
- T-025 and T-026. The native [workbench smoke](../../../desktop/scripts/smoke.mjs) passed context-menu rename and delete, cancellation, physical file refresh, and folder, PDF, Markdown, and other file tags. [Store tests](../../../desktop/src/store/forest-store.test.ts) verified file identity, stale confirmation, interrupted deletion with a replacement, and research links after rename and deletion.
- T-023 and T-030. The native [icon tooltip smoke](../../../desktop/scripts/research-loop-smoke.mjs) verified hover and Tab focus, the current action on a bookmark toggle, Escape, dock-tab controls, dark settings and Discovery modal Close.
- Independent checks matched all four build hashes and the desktop source snapshot. Type checking, all 43 tests, and the native [citation smoke](../../../desktop/scripts/research-tools-smoke.mjs) passed again on this input.
- An independent Electron probe hovered Home, then used Tab to focus Appearance while leaving the pointer on Home. The Appearance tooltip took over, moving the pointer back to Home restored its tooltip, and Escape hid it with focus retained. The theme colors give tooltip text 14.32:1 contrast in light mode and 12.17:1 in dark mode. The default and failed activity status text had at least 5.94:1 contrast across both themes. [Tooltip behavior](../../../desktop/src/renderer/workbench/icon-tooltip.ts) · [Tooltip styling](../../../desktop/src/renderer/workbench/icon-tooltip.css) · [Activity styling](../../../desktop/src/renderer/chat/controls.css)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-018 | Verified | A chat completed in the background and its notice dismissed with Enter on the labeled control. |
| T-019 | Verified | Native smoke reached and highlighted exact PDF text, PDF image regions, Markdown, and chat passages. Multiple evidence items opened a movable and resizable table with working row navigation. A web marker opened its original URL through the shell adapter and exposed the URL tooltip. |
| T-020 | Verified | Chat omitted the Sources and Pin sources controls. Inline citations routed to available evidence and kept the saved excerpt available for a stale source. |
| T-021 | Verified | Search and page activity displayed distinct labels, statuses and details. The combined layout held long and nested details in a narrow dark pane. |
| T-022 | Verified | The captured shared prompt made the focused text or image the default subject for ambiguous questions and instructed DeepSeek to follow an explicitly named subject and use relevant surrounding context. Fixtures covered source and chat selections. |
| T-023 | Verified | The accessible top-right Close icon dismissed overlays in native tests. The popover transition corrected in F-003 passed the PDF and tooltip checks. |
| T-024 | Verified | The raw inspector moved and resized. Expand all and Collapse all changed the full JSON tree, and the plain-response fallback remained readable. |
| T-025 | Verified | Native Explorer rename and delete updated disk and the tree, and cancellation preserved the target. Store tests verified preserved source identity on rename and prevented a replacement from inheriting the deleted source after an interruption. F-001 resolved. |
| T-026 | Verified | Explorer displayed folder, PDF, Markdown, CSV and TSV tags. The badge updated after an extension change. |
| T-027 | Verified | Captured prompts embedded the applicable schemas and documented the supported tools. Checks accepted both valid hosted response forms and rejected malformed metadata, unsupported calls, and invalid citation references. |
| T-028 | Verified | Synthetic Flash and V4 Pro coverage passed a single-request turn, context expansion across web-enabled rounds, optional ambiguity resolution, exact Markdown and citation spans, and response labels. Native smoke exercised the web-tool label and rendered the assembled citations. |
| T-029 | Verified | Original excerpt was absent in anchored chat. Source and Parent conversation navigation still reached the underlying selection after reopening. |
| T-030 | Verified | Reviewed icon and text choices across the renderer. Native hover, keyboard focus, toggle labels and Escape passed, including simultaneous pointer and keyboard interaction. F-002 and F-003 resolved. |

## Findings

- F-001, High, T-025. Interruption after removing a selected file could let an external replacement inherit the retired source ID. The file is staged durably until its identity has been retired, and the interrupted-deletion regression passed.
- F-002, Medium, T-030. A stationary pointer could hide the tooltip for the newly focused keyboard target. The shared tooltip follows the latest pointer or keyboard interaction. The workbench and independent hover/focus checks passed.
- F-003, Medium, T-023 and T-030. Synchronous tooltip display could re-enter native popover opening and cause an exception. Tooltip rendering now waits until the next animation frame. The PDF and tooltip smoke checks passed.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
