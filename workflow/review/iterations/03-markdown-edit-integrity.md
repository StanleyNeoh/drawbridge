# Iteration 03 · Independent Markdown edit integrity review

Reviewed on 2 December 2026 by `qa03`, independent of implementation. The build is the working tree over `16fa0a01d0d28b784e541f767ee90c65e62b125c`. I retested `QA-02-01`, `QA-02-02`, and `QA-01-04` in native Electron. [Iteration plan](../../work/iterations/03-markdown-edit-integrity.md) · [Previous review](02-recovery-and-accessibility.md)

| Reviewed file | SHA-256 |
| --- | --- |
| `desktop/dist/main.js` | `93430761e5d2bc76ae28e74020f5072716c201f8eba58e4f69c0a4988d356121` |
| `desktop/dist/main.css` | `18cd26e6fc8500fe6203d5170377368d2d257314f0e902706977abc95d6542ac` |
| `desktop/src/host/main.cjs` | `70ebfbb4cb338886e196767aba07bb68ac92ec0dc876c95737fd32fce24058a7` |
| `desktop/src/host/preload.cjs` | `19d29ce90d2dcb219463b18a0c5c60b43da87588a7f16719c18a889c67d7565c` |

Windows 11 26H2 build 26300.10075 x64, Electron 45.6.0, Chromium 156.0.8078.114, Playwright Core 1.65.2, and Bun 1.3.14. The 1920 × 1080 display ran at 100% OS scaling. The main viewport was 1160 × 620 CSS pixels at DPR 1. A saved layout reopened at 980 × 600 CSS pixels at forced DPR 1.5. The temporary harness ran under Electron's embedded Node outside the managed AppContainer, using hidden windows and disposable profiles. Electron reported `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`. The native run recorded zero renderer errors.

I checked the frozen hashes with PowerShell `Get-FileHash -Algorithm SHA256`, ran `bun run check` and `bun test` from `desktop`, and independently exercised the packaged renderer using Playwright's Electron driver. Type checking and all four contract tests passed. The implementation lead ran `bun run smoke` on the same build. I used the expected-value Markdown fixture, the two-column PDF, its associated chats and cheatsheet, and disposable missing, malformed, and valid profile snapshots. [Launch and checks](../../../desktop/README.md) · [Native smoke script](../../../desktop/scripts/smoke.mjs)

## Verified changes and retests

| Workflow | Evidence |
| --- | --- |
| `QA-02-01` · Native typing inside the Definition proposal | In each split view, placed the caret after the **t** of **the** in the original Definition sentence and sent native keyboard events for `x`, `y`, and `z`. After each key, compared both complete CodeMirror documents with the original plus exactly the characters sent so far. All comparisons passed and the file retained all 20 lines. |
| `QA-02-01` · Boundary and final paragraph cases | Typed at the end of Definition before its line break in the second pane and on the following blank line in the first. Pressing **Enter** at the end of Definition added one line break and produced 21 lines. In a 16-line variation ending immediately after Calibration with no trailing newline, typing inside Calibration in the first pane and appending at EOF in the second preserved the entire expected document. Discarding the affected proposal in every case preserved the manual text and line breaks in both views. |
| `QA-01-04` · Stale feedback and refinement | Each three-character overlap produced one live-status update naming Definition and explaining how to refine. Focus stayed in the editing pane. Both views disabled Definition acceptance, showed the refinement instruction on its card, and kept Calibration available. Refining regenerated both proposals and highlighted the manually edited Definition as the replacement range. The exact text comparison continued to pass through refinement and discard. |
| Partial acceptance and undo | Accepted Calibration in the pane opposite the manual edit. Both documents matched the manually edited text with just the expected Calibration replacement. **Ctrl+Z** from the original editing pane restored the full pre-acceptance document, including the manually typed characters and all line breaks. Repeated with the opposite pane order. |
| Task entry, locks, and recovery | **Ctrl+Shift+Enter** opened the margin task from the keyboard selection and focused its composer. Escape returned focus to the originating pane. Generation and refinement set both panes to read-only. Typing and **Ctrl+Z** during generation preserved the exact text. The simulated failure returned the prompt and restored editing. Canceling a later request restored editing and preserved the exact document. |
| `QA-02-02` · Broken dock layout | Loaded `{"version":1,"explorerOpen":false,"dock":{"grid":{},"panels":{}}}`. Workbench showed the fallback notice, opened both default groups, and displayed Explorer with its toggle expanded. Closing the app without changing the layout preserved the original fixture bytes. |
| Layout regressions | Missing layout data opened the default groups and Explorer quietly. Truncated JSON and an unsupported version displayed the notice and the same usable defaults. Both invalid fixture files retained their original bytes after an idle close. A later valid profile reopened with three groups, the selected Markdown tab, and Explorer closed as saved, at 980 × 600 with forced DPR 1.5. |
| Workbench pointer and accessible Mind map | Dragging the sash 91 CSS pixels reduced the PDF group from 587 to 496 CSS pixels. The PDF canvas remained rendered at 429 CSS pixels. Chromium's accessibility tree exposed the **Distinguishing repeated quotes** button with the **Branch from Returning to a passage** description. Pressing Enter opened the matching branch question. |

The proposal block now anchors at the start of the following line. At EOF it anchors at the proposed paragraph's first line. Its wrapper uses padding for spacing. The smoke script compares complete CodeMirror text in both panes, including line breaks, through native input and edit operations. The workbench applies its Explorer default after a failed dock restore, and valid layouts still restore the saved preference. [Proposal positioning](../../../desktop/src/markdown/proposals.ts) · [Proposal spacing](../../../desktop/src/markdown/markdown.css) · [Workbench fallback](../../../desktop/src/workbench/index.ts)

## Open findings and verification

- `QA-01-02` remains open under `DB-010`. The tested divider still has no separator role and has `tabIndex: -1`. Verify keyboard resizing and persisted dimensions in both split orientations. [Prior finding](01-windows-host-spikes.md#qa-01-02--medium--keyboard-split-resizing)
- `QA-01-03` remains open under `DB-020`. The two-column canvas reached 429 CSS pixels in the resized group and the fixture reader offers no zoom control. Verify zoom, scrolling and exact selection after reopening the paper with chat beside it. [Prior finding](01-windows-host-spikes.md#qa-01-03--medium--dense-pdf-readability-in-narrow-splits)

| Coverage | Remaining evidence |
| --- | --- |
| Windows input, scaling, and themes | Repeat the `DB-050` matrix on actual elevated Windows scales with touchpad input, Narrator, and Windows light, dark, and high-contrast settings. Forced Chromium DPR exercised rendering and restart in this review. |
| Research and writing | The prototype renders a bundled PDF and uses in-memory Markdown. Folder opening, durable portable storage, selectable and scanned PDF workflows, exact jumps, notes, nested chat, interruption and retry, persisted Markdown edits, rasterisation, graph derivation, library and search are pending. The contract tests cover moved fixture data. Reopen a copied forest in Electron and exercise real source replacement, external overlap and force-close when the corresponding features land. |
| Provider and release | DeepSeek configuration and a live request, scoped permissions and retrieval, citations and evidence history, signed installation and a second-machine reopen are pending. A configured key and public test question are needed for the live check under `DB-046`. Installation and cross-machine workflow checks belong to `DB-053` and `DB-054`. |

## Scores and disposition

| Area | Iteration 02 | Iteration 03 | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 6.5 | 6.5 | The stale instruction and focus behavior held, and Explorer is available immediately after a broken layout. Keyboard resizing, narrow PDF readability, actual display and assistive technology coverage, and the research interface remain open. |
| Functionality | 3.5 | 4.5 | Native input preserved both complete documents across the prior data-loss reproduction and boundary cases. Partial acceptance, undo, refinement, and workbench recovery passed. The full research and writing workflows, provider integration, and release checks remain pending. |
| Code quality | 6.5 | 7.0 | Line-start widget placement, a complete fallback, and exact-document regression assertions close the verified defects with small changes. The test reads internal CodeMirror state from the pinned version. Production write boundaries, authorization, migrations, and end-to-end coverage remain pending. |
| Overall | **5.5** | **6.0** | Arithmetic mean of 6.5, 4.5, and 7.0. |

Close `QA-02-01`, `QA-02-02`, and `QA-01-04`. The retested Wave 0 interactions passed and this review adds no findings. `QA-01-02` and `QA-01-03` carry forward to their linked implementation tasks. The overall goal stays open. [Backlog](../../work/todos/0-wave.md#review-follow-ups) · [Delivery goal](../../sections/deep-work/reviewer/stop-conditions.md)

