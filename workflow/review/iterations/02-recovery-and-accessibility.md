# Iteration 02 · Independent recovery and accessibility review

Reviewed on 2 December 2026 by `qa02`, independent of implementation. The build is the working tree over `16fa0a01d0d28b784e541f767ee90c65e62b125c`. I reviewed layout fallback, stale proposal feedback, and accessible Mind map relationships under `QA-01-01`, `QA-01-04`, and `QA-01-05`, then retested the affected Wave 0 workflows. [Iteration plan](../../work/iterations/02-recovery-and-accessibility.md) · [Previous review](01-windows-host-spikes.md)

| Reviewed file | SHA-256 |
| --- | --- |
| `desktop/dist/main.js` | `c55d731023866dea0dd98f15292259ce6919d0f169ad7615b0b79ba516055b33` |
| `desktop/dist/main.css` | `83cffea5c91ee72b581fe1dc1a2adf9de23ecf645747c07c149d5838efb2bbf5` |
| `desktop/src/host/main.cjs` | `70ebfbb4cb338886e196767aba07bb68ac92ec0dc876c95737fd32fce24058a7` |
| `desktop/src/host/preload.cjs` | `19d29ce90d2dcb219463b18a0c5c60b43da87588a7f16719c18a889c67d7565c` |

The native automation ran on Windows 11 26H2 build 26300.10075 x64 with Electron 45.6.0, Chromium 156.0.8078.114, and Playwright Core 1.65.2. The 1920 × 1080 primary display used 100% Windows scaling. I used content viewports of 1160 × 620 and 800 × 600 CSS pixels with DPR 1, then reopened a saved layout at 980 × 600 with Chromium forced to DPR 1.5. The temporary Playwright harness ran with Electron's embedded Node in a normal desktop process because the managed AppContainer restricts renderer access to the runtime directory. The app reported `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`. All profile fixtures were disposable.

I verified the build hashes with PowerShell `Get-FileHash -Algorithm SHA256` and ran `bun run check` and `bun test` from `desktop`. Type checking and all four portable contract tests passed. The implementation lead's `bun run smoke` passed. I independently drove keyboard and pointer events in the built Electron app, checked the Chromium accessibility tree, and inspected CodeMirror document state and native transactions during the overlap test. The fixtures were the built-in expected-value Markdown, the two-column PDF, the fixture chats and cheatsheet, and temporary missing, truncated, and unsupported layout profiles. [Desktop launch and checks](../../../desktop/README.md) · [Smoke script](../../../desktop/scripts/smoke.mjs) · [Windows fixture matrix](../../../desktop/fixtures/windows/README.md)

## Verified changes and retests

| Workflow | Evidence |
| --- | --- |
| `QA-01-01` · Layout fallback | Opening Workbench with no layout file showed the PDF and chat groups without a warning. Truncated JSON `{"version":1` and an otherwise valid snapshot with `version: 2` both opened the default groups and showed **The saved layout could not be restored. Drawbridge opened the default layout.** I opened the Markdown tab after the truncated-file fallback, docked it below, closed Electron, and reopened the same profile. The three groups and the Markdown panel restored without the warning. Closing an unsupported layout without rearranging it preserved the original file. |
| `QA-01-04` · Stale proposal feedback | Typing three characters inside Definition triggered one update to the live status. It named Definition and instructed the reader to refine. The inline card repeated the recovery step. Focus stayed in the editor. Both views disabled **Accept edit to Definition** and kept **Accept edit to Calibration** enabled. Refining regenerated both proposals using the changed text. The document also lost line breaks during the edit, so close the overlap check only after `QA-02-01` passes. |
| `QA-01-05` · Accessible graph | Chromium's `Accessibility.getFullAXTree` returned four named buttons with descriptions. It exposed the source passage from **Measuring reading drift** to **Returning to a passage**, the branch to **Distinguishing repeated quotes**, and the cheatsheet link to **Reading drift cheatsheet**. At 800 × 600, Tab reached each target from the first graph button and Enter opened and focused its matching panel. The branch also opened under emulated `forced-colors: active`. |
| Markdown entry, locking, and recovery | In the first of two editors, keyboard selection and **Ctrl+Shift+Enter** copied `# Expected value` into the margin chat and focused its request box. Escape returned focus to the same editor. Generating and refining made both editors read-only. Typing while locked preserved the original heading. Standard Tab reached the first proposal action. Accepting in the second editor updated the first and **Ctrl+Z** restored the prior text with Calibration still pending. The failure case restored the failed prompt. Cancellation restored editing and composer focus. |
| Workbench pointer and narrow layout | A native pointer sash drag reduced the PDF group from 587 to 496 CSS pixels. Dragging the Markdown tab into the opening-chat group moved it there. Full shutdown and reopen restored that group at 980 × 600 with forced DPR 1.5. At 800 × 600, the PDF and chat stacked in a 624-pixel-wide dock with Explorer visible. Arrow Right moved from the Markdown Tasks top-level tab to Workbench. |

The host now distinguishes missing and invalid data and forwards that outcome through its two-operation preload boundary. Layout writes still use a temporary sibling file followed by rename. The Mind map derives its button descriptions from the fixture edges. The stale status update occurs on the transition to a stale proposal. The first main interaction run produced zero renderer errors. The separate malformed Dockview test produced the expected restore warning and stayed usable. [Host layout handlers](../../../desktop/src/host/main.cjs) · [Workbench restore](../../../desktop/src/workbench/index.ts) · [Graph relationships](../../../desktop/src/workbench/graph.ts) · [Proposal state](../../../desktop/src/markdown/index.ts)

## Findings

### QA-02-01 · High · Typing beside a proposal removes Markdown line breaks

In **Markdown tasks**, split the editor and generate both suggestions. In the second editor, click inside the original Definition sentence between the letters of **the** and type `x`, then `y` and `z`. Keep the Definition proposal pending. A reader expects only the typed characters to change. The blank line after Definition disappears after `x`. After `yz`, the **Worked example** heading appears at the end of the Definition paragraph in both editors. The CodeMirror document went from 20 lines to 19 after `x` and 17 after `yz`. Discarding both proposals left the structural changes in the document. An ordinary edit with no proposals kept the 20-line structure.

The first CodeMirror document-changing transaction replaced `e average payoff of a decision.\n` with `xe average payoff of a decision.`. The third replaced a range ending in `## Worked example\n` with text ending in `## Worked example`. Refinement can then include the displaced heading and following text in the Definition proposal. This affects `DB-001` and the planned file-backed edit workflow in `DB-031`. The data change reaches the document state before the user accepts an edit. The current fixture keeps that document in memory.

Investigate block widget placement at `line.to` and how it interacts with CodeMirror's native input. Check the entire document in a native edit regression test. It should match the original document plus the typed characters in both editors while suggestions are pending, after discarding, and after refining. Verify that accepting and undoing a separate suggestion preserves the manual text and all line breaks. This case was discovered on Iteration 02. Its status on the previous build is unverified. [Proposal widget placement](../../../desktop/src/markdown/proposals.ts) · [Split synchronization](../../../desktop/src/markdown/editor.ts)

### QA-02-02 · Low · Fallback leaves Explorer hidden after a broken dock snapshot

Create a disposable profile with `{"version":1,"explorerOpen":false,"dock":{"grid":{},"panels":{}}}` in `workbench-layout.json` and open Workbench. The snapshot passes the outer check and fails Dockview restore. The app displays the default-layout notice and opens the two default groups, while Explorer remains hidden. A fresh or unsupported version profile opens those groups with Explorer visible. The reader can reveal Explorer with the toolbar button.

Apply the Explorer default when the full dock restore fails, or describe which preference the fallback kept. Verify this malformed version-1 case alongside the missing, truncated, and unsupported cases. This can be handled with the workbench restore in `DB-010`. [Workbench restore](../../../desktop/src/workbench/index.ts)

## Findings carried forward

- `QA-01-02` remains open under `DB-010`. The sash used for the 91-pixel pointer move exposed no role and had `tabIndex: -1`. Keyboard resizing needs a focusable or named control in both orientations and a persisted-size check. [Prior finding](01-windows-host-spikes.md#qa-01-02--medium--keyboard-split-resizing)
- `QA-01-03` remains open under `DB-020`. At the 496-pixel group width, the rendered two-column PDF canvas was 429 CSS pixels wide. The PDF panel exposes no zoom control. Retest the dense paper with chat open and verify exact selection across zoom and reopen. [Prior finding](01-windows-host-spikes.md#qa-01-03--medium--dense-pdf-readability-in-narrow-splits)

## Pending and unverified coverage

| Coverage | Remaining evidence |
| --- | --- |
| Windows input, scaling, and themes | Native automation covered keyboard and pointer, the host's 100% scale, forced 1.5 DPR, and one emulated forced-colors interaction. The managed desktop was kept at its existing settings. Real elevated Windows scale, touchpad navigation, Narrator speech, and actual Windows theme sessions require the `DB-050` matrix. |
| Research and writing | The forest shell and durable store, selectable and scanned PDFs, exact jumps, notes, durable and nested chat, interruption and retry, rasterisation, persisted Markdown edits, graph derivation from saved links, library and search remain pending. The four contract tests covered fixtures without opening a moved forest in Electron. Test external editor overlap, force-close, source replacement, and full portable reopen through `DB-028`, `DB-037`, `DB-051`, and `DB-052`. |
| Provider and release | DeepSeek settings and a live request, inherited permission decisions, citations, evidence history, packaged installation and cross-machine release verification remain pending. The live smoke run needs a configured key and a public question. The signed installer and second-machine workflow belong to `DB-053` and `DB-054`. |

## Scores and disposition

| Area | Iteration 01 | Iteration 02 | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 6.0 | 6.5 | The recovery notice, live stale guidance, and announced graph relationships improve feedback. Keyboard resizing, split PDF readability, incomplete recovery defaults, real DPI and assistive technology coverage remain open. |
| Functionality | 4.0 | 3.5 | Docking and layout recovery work in the targeted cases. The confirmed Markdown structure damage affects a core writing interaction. Production research, provider, and release workflows are pending. |
| Code quality | 6.5 | 6.5 | The typed load outcome, derived graph descriptions, and repeatable native checks improve the prototype. The interaction between widgets and DOM input needs a document-integrity test. Production persistence and permission paths remain pending. |
| Overall | **5.5** | **5.5** | Arithmetic mean of 6.5, 3.5, and 6.5. |

The checks support closing `QA-01-01` and `QA-01-05`. The new status meets the feedback check in isolation. Keep `QA-01-04` open until ordinary typing preserves the document during an overlap and the reader can safely refine. Prioritize `QA-02-01` and retest it independently before relying on the Markdown interaction for file-backed edits. The tested layout and input APIs support the existing Electron decision. [Backlog](../../work/todos/0-wave.md#review-follow-ups) · [Windows host review](01-windows-host-spikes.md#scores-and-task-disposition)
