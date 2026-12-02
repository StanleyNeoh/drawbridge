# Iteration 01 · Independent Windows host review

Reviewed on 2 December 2026 by `qa01`, independent of implementation. The build is the working tree over `16fa0a01d0d28b784e541f767ee90c65e62b125c` for `DB-001` through `DB-004` and the `DB-005` host decision. This is the first scored implementation review. [Delivery goal](../../../GOAL.md) · [Iteration plan](../../../TODO.md#iteration-01--windows-host-feasibility)

| Reviewed file | SHA-256 |
| --- | --- |
| `desktop/dist/main.js` | `5e670667e8291675c1edb80950d8e8b53a8591b1381c06bca5c948fe09fa7fc5` |
| `desktop/dist/main.css` | `83cffea5c91ee72b581fe1dc1a2adf9de23ecf645747c07c149d5838efb2bbf5` |
| `desktop/src/host/main.cjs` | `bdf362a95aaf4a0679c8e6b9bbc2d5384153717b1fa8f14474684a4c3dedfbf8` |
| `desktop/src/host/preload.cjs` | `19d29ce90d2dcb219463b18a0c5c60b43da87588a7f16719c18a889c67d7565c` |

Windows 11 26H2 build 26300.10075 x64, Electron 45.6.0, Chromium 156.0.8078.114, Bun 1.3.14. The 1920 × 1080 primary display was at 100% Windows scaling. Playwright drove pointer and keyboard events in the native Electron window at 1160 × 620 and 800 × 600 CSS pixels. A third run used 980 × 600 CSS pixels with Chromium forced to DPR 1.5. Each workflow used a disposable profile. Electron reported `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`. Native launch needed a normal desktop process because the managed AppContainer denied access to the runtime directory. The hidden-window capture intermittently returned `UnknownVizError` or an earlier compositor frame. DOM state and geometry were checked after each relevant action. Screenshots that showed the resulting frame informed the readability review.

I rebuilt from `desktop` with `bun run build`, ran `bun run check` and `bun test`, and drove the build with a separate temporary Playwright harness using the bundled Electron Node runtime. Type checking and all four unit tests passed. The lead's `bun run smoke` passed as well. From `desktop/fixtures/windows`, I ran `uv run --python 3.12 --with pymupdf==1.27.1 python verify_fixtures.py --require-paper` with a temporary cache. All five audit entries passed. [Launch instructions](../../../desktop/README.md) · [Smoke tests](../../../desktop/scripts/smoke.mjs) · [Fixture audit and matrix](../../../desktop/fixtures/windows/README.md)

## Verified workflows

| Workflow | Evidence |
| --- | --- |
| Markdown task entry and focus | Split the editor, edited the title in the second view and verified the change in the first, then selected the title by keyboard. **Ctrl+Shift+Enter** opened the task with the exact excerpt and focused the request box. **Escape** collapsed the chat and focused the same editor. **Show task chat** reopened it. |
| Generation and refinement locks | Both views exposed `aria-readonly` during generation. Typing and **Ctrl+Z** left the preexisting title edit intact in both. Generation returned two inline edits in Definition and Calibration. Refinement locked both editors and disabled proposal acceptance until completion. |
| Keyboard proposals and partial acceptance | Starting from the second editor, Tab reached Definition **Accept**, Definition **Discard**, Calibration **Accept**, and Calibration **Discard** in order. Accepting the refined definition in the second editor changed both views. **Ctrl+Z** in the first editor restored the prior sentence. The Calibration proposal remained available in both. |
| Failure, cancellation, and overlap | `/fail` restored editing, returned the failed prompt to the composer, and preserved pending work. Canceling a later request restored both editors and composer focus. The canceled request remained canceled after its response deadline. A manual insertion inside the Definition proposal disabled only that proposal across both views. Accepting and undoing Calibration preserved the manual insertion. |
| PDF and opening chat dock | Explorer exposed the sample files and chats. The real, one-page, two-column PDF rendered alongside the opening chat. At 1160 × 620, dragging the sash left by 91 CSS pixels reduced the PDF group from 587 to 496 CSS pixels and left the chat at 441. A full Electron shutdown and reopen with the same profile restored the 496-pixel group. |
| Graph navigation | Opened **Mind map** and clicked the **Reading drift notes** and **Repeated quotes** nodes on the actual Cytoscape canvas. The Markdown source and matching branch question opened. At 800 × 600, pressing Enter on a graph list entry opened the same branch and focused its panel. |
| Pointer tab drag and scaled restore | At 1160 × 620, with the Markdown tab in the left group, activated **Returning to a passage** in the right group. Held the pointer 24 CSS pixels from the Markdown tab's left edge at mid-height, moved 14 pixels to start the drag, then moved into the opening-chat tab and released. The Markdown tab joined the right group. Restarted at 980 × 600 and forced DPR 1.5 using the same profile. The tab remained in that group. Dragging the sash at that scale widened the PDF group from 404 to 448 CSS pixels. Playwright's `locator.dragTo` timed out waiting for a stable target in the hidden window. The explicit pointer sequence completed the native drop. |
| Narrow layout | On a fresh profile at 800 × 600, the workbench allocated 176 CSS pixels to Explorer and stacked the 624-pixel-wide PDF and chat panels. Arrow navigation in the app tabs opened Workbench from Markdown. With the Markdown task open, two 546-pixel-wide editors stacked beside the 254-pixel chat. The document had zero horizontal overflow. |
| Portable contracts | The tests copied the fixture into a path with spaces and Unicode and compared resource revisions and quote ranges. The nested branch transcript preserved its ancestor cutoffs. The missing PDF retained its excerpt. The tests checked resource ID and path validation, a normalized scanned region, cited mock answers, revision-based edits, timeout, and abort. |
| Fixture contents | The independent audit checked SHA-256, page counts, quote bounds and contexts, and the image-only scan region. It verified `two-columns.pdf`, `mixed-scan.pdf`, the source replacement, arXiv paper version 7, and the math Markdown with repeated quotes. The fixture guide supplies the expected results and Windows matrix for later workflows. |

The completed native interaction run recorded zero renderer errors. The code inspection confirmed a narrow preload bridge, trusted sender checks on both layout calls, and asset requests limited to the bundled files. Profile-local layout writes use a temporary sibling file followed by rename. The Markdown proposal mapper and acceptance check protect the original range against overlapping edits. The portable fixture tests use the proposed record shapes and exercise path validation. Production loading, migration, realpath containment, and recovery remain assigned to the forest store. [Electron host](../../../desktop/src/host/main.cjs) · [Editor synchronization](../../../desktop/src/markdown/editor.ts) · [Proposal mapping](../../../desktop/src/markdown/model.ts) · [Portable contracts](../../../desktop/src/shared/README.md)

## Findings

### QA-01-01 · Medium · Missing layout recovery notice

In a disposable Electron profile, put truncated JSON in `workbench-layout.json` and open Workbench. The default PDF and chat groups opened with an empty, hidden status. A second launch using valid JSON with an unsupported layout version opened the same default groups and displayed **The saved layout could not be restored. The default layout is open.** The host returns the same `null` for missing and unreadable data, so the renderer treats corrupted storage as a first launch. Readers lose their saved arrangement without an explanation.

For `DB-002`, carry the load outcome through the preload bridge and announce a fallback when existing layout data cannot be read. Verify missing data opens the defaults quietly, malformed and unsupported data open the defaults with a notice, and a subsequent valid snapshot restores on restart. [Layout load](../../../desktop/src/host/main.cjs) · [Workbench restore](../../../desktop/src/workbench/index.ts)

### QA-01-02 · Medium · Keyboard split resizing

Open the default PDF and chat groups and traverse the workbench with Tab. The divider exposes no separator role, name, current value or focus stop. **Dock right** and **Dock below** move tabs, and resizing the split requires pointer input. A keyboard reader can change which panel opens but cannot widen a narrow reading pane.

Carry this into `DB-010`. Provide a focusable divider with keyboard resizing or equivalent named controls. Verify a keyboard-only user can widen and narrow both orientations, perceive the change, and recover those dimensions after restart at a narrow viewport. [Workbench controls](../../../desktop/src/workbench/index.ts)

### QA-01-03 · Medium · Dense PDF readability in narrow splits

At 1160 × 620, resize the PDF group to 496 CSS pixels with the chat beside it. The paper is about 440 CSS pixels wide after padding and its two-column body text is difficult to read at normal viewing distance. The raster retains detail, and the fixture panel offers fit-to-width only. Panel resizing therefore trades chat space for readable paper text.

Carry this into `DB-020`. Verify reader zoom and scrolling let a reader inspect both columns with chat open at the measured width, and preserve the selection anchor through zoom and reopen. [PDF panel](../../../desktop/src/workbench/panels.ts) · [Reader sizing](../../../desktop/src/workbench/workbench.css)

### QA-01-04 · Low · Stale proposal feedback

Generate both suggestions, then insert a letter inside the original Definition sentence. The associated **Accept** button disables in both views and the card reads **Changed since proposal · Definition**. The live footer continues to report suggestions in Definition and Calibration. A keyboard or screen-reader user has no immediate announcement explaining the stale edit or how to obtain a fresh proposal.

For `DB-001` or the `DB-031` production flow, announce the affected proposal and refinement path when it first becomes stale. Verify the announcement occurs once, the other proposal remains available, and further typing keeps focus in the editor. [Proposal updates and status](../../../desktop/src/markdown/index.ts) · [Proposal controls](../../../desktop/src/markdown/proposals.ts)

### QA-01-05 · Low · Graph relationships in the accessible node list

Open **Mind map** and inspect the accessibility tree. It contains four named node buttons and the canvas is hidden from assistive technology. The visible edges distinguish the source passage, branch, and cheatsheet. The corresponding relationships are absent from the accessible list, so a reader can open targets by name but cannot discover why they are connected.

Give the accessible representation the same relationship information as the graph by `DB-034` or in the `DB-002` follow-up. Verify the source-to-chat, parent-to-branch, and chat-to-cheatsheet relationships are available to a keyboard or screen-reader user, and the node actions still open and focus the correct panels. [Graph renderer](../../../desktop/src/workbench/graph.ts)

## Deferred and unverified coverage

| Coverage | State and evidence needed |
| --- | --- |
| Windows scaling, input, and themes | Real OS scaling above 100%, touchpad behavior, Narrator, and actual light, dark and high-contrast sessions are unverified. Repeat the fixture matrix on Windows with OS scale set to the requested values and log the window, viewport, and input device. The current render uses a light theme. |
| Research loop and source integrity | Folder selection, durable chats, selectable PDF text, scan-region capture, exact jumps, notes, nested branch creation, and retry/recovery are pending. Run the PDF and scratch-forest cases in `DB-020` through `DB-028`. The portable contract copy passed independently of the app. Live forest relocation and source replacement remain to be exercised in the app. |
| Writing and discovery | The Markdown task spike covers in-memory diffs. Disk-backed revision checks and a separate external-editor overlap, inline suggestions, rasterisation, graph derivation from saved links, library organization, and search remain pending in `DB-030` through `DB-037`. |
| Provider, settings, and permissions | The mock fixture verifies the proposed result shape. DeepSeek, model settings, actual consent and denial, deployment evaluation, retrieval, web search, claim jumps, and evidence history remain pending in `DB-040` through `DB-046`. A live smoke run needs configured provider credentials and a public test question. |
| Distribution and release | The lead verified a disposable unpacked win-x64 launch with the bundled fixtures and recorded it separately. Signed installation, a second Windows machine, full durability checks, and the PDF-to-cheatsheet-to-diff release workflow remain open in `DB-050` through `DB-054`. [Host decision and distribution check](../../consultant/desktop-implementation/host-decision.md) |

## Scores and task disposition

| Area | Score | Basis |
| --- | ---: | --- |
| UI/UX | 6.0 | Clear editor and workbench structure, visible focus, accessible preset actions, predictable selection-to-composer flow, and usable stacked layouts. Deductions cover keyboard resizing, zoom at small splits, incomplete recovery and graph announcements, and pending DPI, assistive technology and research surfaces. |
| Functionality | 4.0 | Both targeted interaction spikes work, including independent directional input, partial acceptance, stale-edit protection, cancellation, and persistent docking. The forest, research loop, live provider and full release workflow remain substantially incomplete. |
| Code quality | 6.5 | Isolated renderer, focused preload, portable record types, deterministic examples, revision checks, and repeatable build and tests. Silent layout fallback is a verified gap. Production storage and authorization paths and most end-to-end tests are still pending. |
| Overall | **5.5** | Arithmetic mean of 6.0, 4.0, and 6.5. |

The observed interactions support accepting `DB-001` and the workbench feasibility in `DB-002`. Keep the full OS scaling matrix open for `DB-050`. The independent contract and fixture checks support accepting `DB-003` and `DB-004`. The remaining issues have implementation paths within Electron, so the Windows results support the Electron host decision in `DB-005` alongside the lead's dependency and distribution check. There is no previous implementation build to compare for regressions. Prioritize the silent layout fallback, then carry the remaining fixes into their linked interaction and accessibility tasks. [Windows backlog](../../../TODO.md)
