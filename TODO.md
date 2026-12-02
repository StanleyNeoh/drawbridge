# Drawbridge implementation backlog

Read [GOAL.md](GOAL.md) before planning an iteration, requesting its independent review, or deciding when to stop. This is the live checklist for the Windows desktop MVP. [The current brainstorm](brainstorm/brainstorm.md) defines the product. [Desktop implementation research](research/consultant/desktop-implementation/README.md) describes the host candidates. The [older extension backlog](research/product/TODO.md) is historical reference.

## Scheduling and ownership

One lead owns shared contracts, the integrated Windows build, and this checklist. Schedule up to three independent implementation workstreams alongside the lead. Each agent owns its feature files and tests. Use isolated worktrees when edits might overlap. Give shared schemas, shell composition, dependencies, and build configuration a single writer. Agents agree on shared types and small fixtures first so UI, storage, provider, and graph work can proceed against mocks. A task's dependencies gate its acceptance. Independent work can start earlier once its inputs are agreed. Mark tasks complete after their acceptance evidence is recorded.

Integrate in small runnable increments. After each iteration, spawn a separate UI/UX and QA reviewer and run the [GOAL.md review cycle](GOAL.md#review-after-every-iteration). Schedule fixes from its report alongside the next ready tasks. Keep the integration lead available to resolve contract changes, review merges, and prepare the build.

The waves describe integration order. When a workstream becomes free, pull the next ready task from any wave. For example, prepare DeepSeek settings and permission fixtures after the model and storage contracts land, build the map against hand-authored forest links before rasterisation lands, and prepare packaging and portability checks while the live AI work is underway.

| Wave | Parallel work for up to three implementation agents | Lead and integration gate |
| --- | --- | --- |
| 0 · Choose the host | Markdown task spike `DB-001`, docking and graph spike `DB-002`, storage and fixture contracts `DB-003` through `DB-004` | `DB-005` compares the runnable spikes and records the Windows host decision. |
| 1 · Foundation | Shell and Explorer `DB-010`, forest persistence `DB-011`, provider and job contracts `DB-012` | `DB-013` integrates a runnable Windows shell using a mock model and a disposable forest. |
| 2 · Research loop | PDF `DB-020` and `DB-021`, anchored chat `DB-022` through `DB-024`, Markdown and notes `DB-025` through `DB-027` | `DB-028` proves source-to-nested-branch round trips and exact jumps on Windows. |
| 3 · Writing and navigation | Markdown tasks `DB-030` through `DB-032`, rasterisation and Mind map `DB-033` and `DB-034`, conversation library and search `DB-035` and `DB-036` | `DB-037` runs the branch-to-cheatsheet-to-diff workflow across the integrated UI. |
| 4 · Live AI and evidence | DeepSeek and model evaluation `DB-040` and `DB-041`, retrieval and citations `DB-042` and `DB-045`, search permissions and web adapter `DB-043` and `DB-044` | `DB-046` checks providers, scopes, and evidence end to end. Credential-free work proceeds against the mock. |
| 5 · Release verification | Windows UX and accessibility `DB-050`, durability and portability `DB-051` and `DB-052`, packaging and acceptance `DB-053` and `DB-054` | Integrate fixes, run the independent release review, and apply the `GOAL.md` stop rule. |

## Wave 0 · Prove the interaction and decide the host

- [x] **DB-001 · Markdown task spike.** On Windows, prototype a selection action that opens a collapsible right-margin chat in a Markdown editor. Use a deterministic delayed response with edits in two sections. Lock the document across views during generation and refinement, then accept and undo one edit while another stays pending. Include keyboard focus and failure recovery. Start with Electron and CodeMirror 6 as proposed in the desktop research. [Native verification](research/review/iterations/01-windows-host-spikes.md#verified-workflows)
- [x] **DB-002 · Workbench and graph spike.** Prototype an Explorer beside dockable PDF, Markdown, and chat tabs. Drag and resize panels and recover the layout on restart. Open linked file and chat nodes from a small graph fixture. Validate the proposed Dockview and Cytoscape.js integrations at narrow and high-DPI Windows sizes. [Native verification at 100% and forced 1.5 DPR](research/review/iterations/01-windows-host-spikes.md#verified-workflows)
- [x] **DB-003 · Shared contracts.** Define UUID chat records, parent links, relative resource IDs, versioned passage anchors, document revisions, settings and permission scopes, app-to-host commands, and deterministic provider fixtures. Use hand-authored example forests to validate what must survive moving the folder. [Contracts and round-trip tests](desktop/src/shared/README.md)
- [x] **DB-004 · Windows fixtures and verification matrix.** Prepare a public selectable paper, dense two-column PDF, mixed scanned PDF, repeated quotes, a Markdown cheatsheet with math, and fault cases for path moves, source replacement, stale diffs, and interrupted runs. Record expected anchors and the Windows, display scaling, viewport, and input configurations to test. [Fixture audit](desktop/fixtures/windows/README.md#fixture-audit)
- [x] **DB-005 · Host decision.** Depends on `DB-001` and `DB-002`. Record observed usability, remaining API or layout constraints, dependency and distribution checks, and the chosen host. Compare a fallback using the same critical interaction if the standalone spike fails. Use the existing VS Code prototype as reference evidence. [Electron decision](research/consultant/desktop-implementation/host-decision.md)

## Wave 1 · Build the foundation

- [x] **DB-014 · Appearance and compact workbench controls.** Integrate with `DB-010`. Add persistent **Light** and **Dark** choices to application settings. Apply the active theme to the shell, editor, inline proposals, PDF controls, chat, and Mind map as those surfaces land. Follow VS Code’s compact tab, tree, and toolbar layout. Consolidate duplicate actions and use named, keyboard-accessible icon buttons with tooltips where the action is familiar. Preserve clear labels for research actions. [Workspace requirements](brainstorm/brainstorm.md#workspace-layout)
- [x] **DB-010 · Windows shell and Explorer.** Depends on `DB-003` and `DB-005`. Open a local folder as a forest, show its nested files, and open eligible files in editor tabs. Implement panel drag, resize, reveal, keyboard access, and layout restore. Put passage chats beside the source by default. Keep machine-specific layout state outside the portable forest.
- [x] **DB-011 · Portable forest store.** Depends on `DB-003`. Store conversations as UUID files under `.chats/` and notes, anchors, and screenshots under `.meta/`. Add atomic writes, migrations, filesystem containment, change detection, and safe recovery from unreadable or partial data. Preserve original excerpts when a file is missing. Prove round trips with fixtures and keep derived views rebuildable.
- [x] **DB-012 · Model and job boundary.** Depends on `DB-003`. Provide a mock adapter with repeatable answers, suggested edits, evidence, cancellation, and failures. Commit chat requests before dispatch. Define attempt IDs and a trusted filesystem, credential, and network boundary. Keep tasks independent of the visibility of their tab.
- [x] **DB-013 · Integrated development build.** Depends on `DB-010`, `DB-011`, and `DB-012`. Document repeatable Windows setup, launch, and verification commands. Run the shell against a disposable fixture with a deterministic model, prove the UI can reopen it, and publish the first review build.

## Wave 2 · Complete the deterministic research loop

- [x] **DB-020 · PDF reader and text selection.** Depends on `DB-004` and `DB-013`. Reuse applicable PDF.js and anchor work from the spike. Render all pages, expose page jump, bookmarks, and zoom, and preserve standard selection and exact highlights across reload, zoom, and splits. Exercise columns, ligatures, and repeated quotes.
- [x] **DB-021 · Scanned PDF selection.** Depends on `DB-020`. Compare OCR and page-region screenshots on scanned prose, equations, and figures. Record which fallback ships. Implement the chosen path for asking and notes, preserve the page and region across reopen, and report when the configured model cannot use image or extracted evidence.
- [x] **DB-022 · Chat, tree creation, and selection branches.** Depends on `DB-011`, `DB-012`, and `DB-013`. Start a tree when a question is submitted from a file, route later direct questions from the same root to separate chats in that tree, and support standalone chat roots. Keep regular follow-ups in the same chat. Create recursive child chats from selected chat text and assemble only the ancestor path through each branch point. Add immediate **Explain this** for PDF and answer passages. Verify the exact outbound conversation against fixtures.
- [x] **DB-023 · Branch navigation and background answers.** Depends on `DB-020` and `DB-022`. Persist source markers and exact bidirectional jumps, the collapsible branch tree, the expandable ancestor path, branch labels, and bookmarks. Announce completion without stealing focus. Keep unread state in markers, the tree, and open tabs until the answer is opened.
- [x] **DB-024 · Cancel, interruption, and retry.** Depends on `DB-012` and `DB-022`. Show running jobs and cancellation. Warn on normal window close where the host supports it and cancel remaining work on confirmed exit. Recover abandoned questions as **Interrupted** at their anchor. Retry in place with a new attempt ID and ignore superseded completions.
- [x] **DB-025 · Markdown nodes and source links.** Depends on `DB-003` and `DB-013`. Open standard Markdown files, preserve ordinary selection, and expose **Ask about selection** and **Add task**. Restore anchored excerpts after document changes when the match is unambiguous. Preserve the original quote and show an unavailable location otherwise. Verify keyboard actions and forest-relative link resolution.
- [x] **DB-026 · Notes and highlight management.** Depends on `DB-020` and `DB-022`. Support passage notes on PDFs and chats and notes on whole answers. Allow optional titles and edits to title or body. Group identical anchors, show overlapping anchors distinctly, and support removing a standalone highlight. Confirm exactly which linked notes, chats, and descendant branches a linked deletion affects and verify cancellation preserves them.
- [x] **DB-027 · Resource identity and relocation.** Depends on `DB-011` and `DB-020`. Resolve known PDF renames and in-forest moves, handle exact duplicate ambiguity, and distinguish replacement files at the original path. Keep chats, saved excerpts, and unavailable indicators for missing sources. Prove the linked data survives a folder move.
- [x] **DB-028 · Windows research-loop verification.** Depends on `DB-021` through `DB-027`. Use a real PDF and mock response to verify notes, question submission, continued reading, a nested branch, close and reopen, exact source and parent jumps, and a scanned-page selection. Record display and focus issues for the independent review.

## Wave 3 · Connect writing, rasterisation, and discovery

- [x] **DB-030 · Markdown task conversation.** Depends on `DB-005`, `DB-012`, and `DB-025`. Build the collapsible right-margin chat from **Add task**. Use the selection as the starting context while allowing requests anywhere in the active file. Make every view of the file read-only during generation and refinement. Restore editing after success, cancellation, or failure. Keep the conversation available for further refinement.
- [x] **DB-031 · Inline proposals and individual acceptance.** Depends on `DB-030`. Show separated edits in their document locations and let readers accept or discard them individually. Keep accepted edits undoable and base later refinements on current text. Prevent stale proposals from overwriting overlapping changes after the lock releases or from an external editor. Verify partial acceptance and history after refinement.
- [x] **DB-032 · Inline writing suggestions.** Depends on `DB-012` and `DB-025`. Add the Markdown inline writing suggestions from the brainstorm. Verify acceptance, dismissal, focus handling, and interaction with a locked document and pending task diffs.
- [x] **DB-033 · `/rasterise` tool.** Depends on `DB-012`, `DB-022`, and `DB-025`. Parse the requested topic and filename, generate against the active branch's ancestor path, and create a regular Markdown file within the forest. Embed a portable link to the source chat and preserve source attribution, with unverified claims clearly marked. Handle filename collisions without losing existing content. Verify the file can start a new tree when questioned and does not automatically attach to the source chat.
- [x] **DB-034 · Forest Mind map.** Depends on `DB-010` and `DB-011`. Build the graph from eligible files and persisted links from source passages, parent conversations, and linked cheatsheets. Support navigation to files, chats, and resolvable anchors. Validate zoom, pan, focus, sensible filtering, and the behavior after rename, reopen, or forest copy. Verify cheatsheet edges with `DB-033` fixtures before marking complete.
- [x] **DB-035 · Tree library.** Depends on `DB-022`. Generate default tree titles with a local fallback, support renaming, and organize trees in saved folders. Verify asynchronous title generation preserves manual edits and that moving a tree within the library preserves source and branch links.
- [x] **DB-036 · Forest search.** Depends on `DB-027` and `DB-035`. Search titles, opening questions, original excerpts, and nested messages. Group snippets under collapsible tree matches and open the exact result. Support current resource, all-forest, resource, match-type, and unavailable-source filters. Rebuild from a copied forest.
- [x] **DB-037 · Writing-loop verification.** Depends on `DB-030` through `DB-036`. From a PDF question, branch, rasterise a Markdown file, open its source link, ask from the cheatsheet, and refine two separate edits in the margin chat. Accept only one and undo it. Verify tree search and mind map navigation. Capture evidence for the independent review.

## Wave 4 · Add live AI, permissions, and grounding

- [x] **DB-040 · DeepSeek and model settings.** Depends on `DB-012`. Support user-provided DeepSeek API tokens and model selection in settings. Store credentials in OS-backed storage outside the forest and omit them from logs, exports, and model payload metadata. Handle missing and invalid keys, timeouts, rate limits, cancellation, and provider capabilities. Run an approved live smoke test on public data when a token is available.
- [x] **DB-041 · Inference evaluation.** Depends on `DB-004` and `DB-012`. Compare candidate model and deployment setups using public fixtures, including DeepSeek. Record answer quality, citation reliability, supported image or tool inputs, latency, cost, setup, and whether excerpts leave the device. Record the MVP provider scope and how settings expose supported models. Include a live DeepSeek run from `DB-040` in final evidence.
- [x] **DB-042 · Bounded source retrieval.** Depends on `DB-020`, `DB-021`, `DB-025`, and `DB-012`. Begin with a selection and paragraph, support bounded expansion and an explicit question scope, and extract evidence from eligible PDFs and Markdown as authorized. Record exact spans or image regions and scanned pages skipped. Resolve which Markdown files may join forest-wide scope and validate all retrieval against the policy in `DB-043`.
- [x] **DB-043 · Forest and tree permissions.** Depends on `DB-003` and `DB-011`. Implement inherited settings, explicit overrides, effective-value display, scope checkboxes, subfolder exclusions, and current-question and carried-forward grants. Verify that carry applies within the tree and its branches, revocation affects later requests, and excluded or out-of-forest content cannot be read through the search tool.
- [x] **DB-044 · Web search.** Depends on `DB-012` and `DB-043`. Add the per-question **Search the web** control and AI-suggested search. In ask mode show the exact editable query and dispatch only the approved query. Respect automatic settings and scoped overrides. Verify denied, edited, repeated, and automatic queries and persist which searches ran.
- [x] **DB-045 · Claim citations and evidence history.** Depends on `DB-042` and `DB-044`. Show claim-level PDF and web citations with exact PDF jumps and links to original pages. Give readers access to which pages, lines, image regions, and searches supported the answer and what scanned pages were skipped. Verify missing or invalid evidence cannot produce a misleading link.
- [x] **DB-046 · Live and policy integration checks.** Depends on `DB-040` through `DB-045`. Run a real provider request with permitted evidence. Inspect fixture transports for branch leakage, denied cross-resource reads, unapproved queries, credentials, and absolute local paths. Compare answers and citations against the evaluation set. Record a specific blocker if required live verification is unavailable.

## Wave 5 · Validate and package the release

For `DB-050`, verify `DB-014` by switching themes with panels open, opening another forest, and restarting. Inspect selections, diffs, graph labels, and focus indicators in both themes. At 800 × 600, use the compact controls by keyboard and confirm each icon has a discoverable action and a usable target.
- [ ] **DB-050 · Windows UX and accessibility.** Depends on `DB-028`, `DB-037`, and `DB-046`. Test clean launch, keyboard navigation, dragging and resizing, focus restoration, readability beside the PDF, zoom and high DPI, themes, rich chat/math, and error or permission prompts. Inspect the graph on a larger forest for readability and navigation cost.
- [x] **DB-051 · Durability and fault recovery.** Depends on `DB-024`, `DB-027`, and `DB-031`. Test force quit, simultaneous windows, external file changes, partial writes, rename and replacement, stale suggestions and replies, interrupted requests, and retries. Verify accepted edits, saved notes, and links remain usable.
- [ ] **DB-052 · Forest portability.** Depends on `DB-033`, `DB-034`, `DB-036`, and `DB-051`. Copy a populated forest to a different Windows machine or document what blocks that test. Verify all source and chat links, search, notes, screenshots, and settings after relocation. Verify credentials and machine-specific window state stay outside the copied folder.
- [ ] **DB-053 · Windows package and onboarding.** Depends on `DB-037` and `DB-046`. Produce a reproducible Windows package and test clean installation and launch. Document opening or moving a forest, DeepSeek setup and data flow, scanned PDF support, and recovery. Record the supported Windows configurations.
- [ ] **DB-054 · Release workflow verification.** Depends on `DB-050` through `DB-053`. Run the complete research workflow on the packaged app with a real paper, a scanned region, live DeepSeek, selected edits, and a reopened forest. Verify the task list against the brainstorm and provide the build and evidence for the independent final review in [GOAL.md](GOAL.md#when-to-stop).

## Review follow-ups

Add every actionable in-scope finding from each independent report as an unchecked task here or in the relevant wave. Use a stable `QA-<iteration>-<number>` task ID with a report link, severity, dependencies, and acceptance evidence. Keep deferred product ideas in the brainstorm's future scope, with the disposition recorded in the review.

- [x] **QA-01-01 · Medium · Layout recovery notice.** Depends on `DB-002`. Open defaults quietly for a missing layout, show a notice for malformed or unsupported saved data, and verify a subsequent valid layout restores on restart. [Finding](research/review/iterations/01-windows-host-spikes.md#qa-01-01--medium--missing-layout-recovery-notice) · [Verification](research/review/iterations/02-recovery-and-accessibility.md)
- [x] **QA-01-02 · Medium · Keyboard split resizing.** Depends on `DB-002`. Include in `DB-010`. Provide accessible keyboard resizing for both split orientations and verify the new dimensions survive restart at a narrow viewport. [Finding](research/review/iterations/01-windows-host-spikes.md#qa-01-02--medium--keyboard-split-resizing)
- [x] **QA-01-03 · Medium · Dense PDF readability.** Depends on the reader in `DB-020`. At a 496-pixel dock width, verify zoom and scrolling expose both columns with chat open and preserve the passage anchor across zoom and reopen. [Finding](research/review/iterations/01-windows-host-spikes.md#qa-01-03--medium--dense-pdf-readability-in-narrow-splits)
- [x] **QA-01-04 · Low · Stale proposal feedback.** Depends on `DB-001`. Announce an overlapping change and how to refine, leave the other proposal available, and preserve editor focus. [Finding](research/review/iterations/01-windows-host-spikes.md#qa-01-04--low--stale-proposal-feedback) · [Verification](research/review/iterations/03-markdown-edit-integrity.md)
- [x] **QA-01-05 · Low · Accessible graph relationships.** Depends on `DB-002`. Expose source, branch, and cheatsheet relationships in the accessible node list and verify keyboard activation opens the named panel. [Finding](research/review/iterations/01-windows-host-spikes.md#qa-01-05--low--graph-relationships-in-the-accessible-node-list) · [Verification](research/review/iterations/02-recovery-and-accessibility.md)
- [x] **QA-02-01 · High · Typing beside a proposal removes Markdown line breaks.** Depends on `DB-001`. Verify the entire document in both views after typing in and beside a proposal, discarding it, refining, and undoing acceptance of a disjoint proposal. [Finding](research/review/iterations/02-recovery-and-accessibility.md#qa-02-01--high--typing-beside-a-proposal-removes-markdown-line-breaks) · [Verification](research/review/iterations/03-markdown-edit-integrity.md)
- [x] **QA-02-02 · Low · Broken dock layout hides Explorer on fallback.** Depends on `DB-002` and `QA-01-01`. Load a broken dock grid with Explorer saved as closed, then verify the recovery notice, both default groups, and the default open Explorer. [Finding](research/review/iterations/02-recovery-and-accessibility.md#qa-02-02--low--fallback-leaves-explorer-hidden-after-a-broken-dock-snapshot) · [Verification](research/review/iterations/03-markdown-edit-integrity.md)

- [x] **QA-05-01 · Medium · Whole-file chat source link.** Restore the source button on submission and restart, including a standalone-chat regression check. [Finding](research/review/iterations/05-foundation.md)

- [x] **QA-06-01 · High · Cancel the host Markdown request.** Propagate cancellation to the provider, including during exit, and suppress late results. [Finding](research/review/iterations/06-integrated.md)
- [x] **QA-06-02 · High · Preserve conflicting Markdown drafts.** Keep the external revision and local edits recoverable through closing, switching and restart. [Finding](research/review/iterations/06-integrated.md)

- [x] **QA-07-01 · Medium · Accessible graph relationships.** Name both endpoints for anchored and whole-file links and verify keyboard activation on a larger real graph. [Finding](research/review/iterations/07-release.md)
- [x] **QA-07-02 · Medium · Background answer focus.** Switch away before the question receipt, preserve the active document, and keep the answer unread until opened. [Finding](research/review/iterations/07-release.md)

### User review · 2 December 2026

The user reported these issues after the release-candidate review. The checks below describe what to verify in the workbench. [Original feedback](research/review/iterations/09-user-workbench-review.md)

- [x] **QA-09-01 · Markdown task context menu.** Move **Add task** from the top-right toolbar into a context menu at the mouse pointer. Verify that right-clicking selected Markdown preserves the selection and that the action remains accessible by keyboard.
- [x] **QA-09-02 · Workbench as the main application.** Open directly into the workbench and remove the separate **Markdown tasks** tab. Verify that a first-time user can open a folder and reach its Markdown files from Explorer.
- [x] **QA-09-03 · Dock controls.** Remove the side-dock and bottom-dock toolbar icons. Verify that dragging a tab can still create either split and that keyboard users can reach equivalent commands.
- [x] **QA-09-04 · Task creation in a real Markdown file.** Reproduce the reported failure from a Markdown tree node opened in Explorer. Verify that **Add task** opens the task conversation for the selected passage and accepts an edit request.
- [x] **QA-09-05 · DeepSeek response fixtures.** Provide a list of predefined response texts for testing. Verify that a question and a follow-up display the expected mock replies through the normal conversation UI without a key.
- [x] **QA-09-06 · Continue an existing conversation.** Ensure a visible, keyboard-focusable message field is available after an answer and when reopening the conversation. Verify that sending a follow-up appends it and its reply to that same conversation.
- [x] **QA-09-07 · Verify real workbench functionality.** Start with a new folder and a reader-created Markdown file. Open it, start a task from a selection, apply an edit, and continue a chat using the mock replies. Restart and verify the edited file on disk and the saved conversation. Record and fix any step that depends on hardcoded sample content.

- [x] **QA-09-08 · Highlight the example PDF.** Reproduce the issue in the same example PDF exposed by the application. Verify that dragging across selectable text selects the intended words, that the highlight action creates a visible marker, and that reopening the PDF restores it.
- [x] **QA-09-09 · Create a new branch.** Starting from the example PDF, ask about a passage, select text in the answer, and create a child conversation. Verify that the child accepts its first question, appears under the parent, and returns to the selected answer passage after reopening. Record the first step where branch creation fails.

### Iteration 12 user review

The user reported these issues on 2 December 2026. [Original review](research/review/iterations/12-user-workbench-review.md)

- [x] **QA-12-01 · Conversation hierarchy in Explorer.** Expand a source tree node to see its conversations, including those started with **Ask about source**. Show a left-hand `source` tag for whole-source chats and `anchored` for passage chats. Each attached conversation should appear once under its root. Show standalone conversations alongside the other roots and remove the separate Conversations dropdown.
- [x] **QA-12-02 · Delete from the passage or Explorer.** Replace the **Notes and highlights** toolbar icon with right-click deletion on a saved selection or its Explorer item. Verify both entry points for highlights, notes and attached conversations, plus deletion of a standalone chat in Explorer. Check the deletion preview, cancellation and saved result after reopening.
- [x] **QA-12-03 · Enter sends a chat message.** Verify that Enter submits exactly once in a new chat and in the follow-up field of an existing chat.
- [x] **QA-12-04 · Formatted assistant replies.** Render Markdown, rich text and LaTeX in assistant messages. Verify headings, emphasis, lists, code and both inline and display math in a saved reply. Check that selecting rendered text still supports branching.
- [x] **QA-12-05 · Research scope layout.** Group and label the available source and permission options so readers can identify what will be included and change it beside an open paper. Verify legibility in a narrow chat pane.
- [x] **QA-12-06 · Chat details layout.** Place **Bookmark conversation** with the editable details and give **Save** and **Cancel** a distinct action row. Verify spacing, keyboard order, and the result of saving or canceling.
- [x] **QA-12-07 · Hover preview for saved passages.** Hover over a highlighted or anchored region to preview its associated note or conversation. Verify that the preview shows the matching content and disappears when the pointer leaves.
- [x] **QA-12-08 · Click away to clear selection.** Click outside an active passage and verify that its selection styling and selection actions clear. Reopen the saved highlight to verify it is still available.
- [x] **QA-12-09 · DeepSeek after key setup.** Reproduce the user's path through the visible settings from the default local mock. Enter and save a DeepSeek key, observe which provider is active, then send a question and a follow-up. Verify the selected DeepSeek model answers and the setting survives restart. Record any step that leaves the mock active or silently substitutes its reply.

## Iteration log

### Iteration 15 user review

The [user review](research/review/iterations/15-user-selection-and-chat.md) defines these acceptance checks.

- [x] **QA-15-01 · Stable selection actions.** Select content at narrow widths, then invoke the pointer or keyboard context menu. Verify an input and Add note / Explain this actions without moving the document, chat or selection.
- [x] **QA-15-02 · Save and explain a passage.** Save an empty note as a highlight, save a typed note, and submit a typed first question to a new conversation anchored to the selection.
- [x] **QA-15-03 · PDF standard fonts.** Send a question about a PDF and verify that the shipped renderer and host resolve their font data without the reported warning.
- [x] **QA-15-04 · Formatted mock replies and math.** Read actual local mock answers with Markdown structure and typeset inline and display equations. Verify that selecting rendered content still supports branching.
- [x] **QA-15-05 · Compact workbench and map.** Remove the Resize and Library toolbar icons and the redundant list of buttons below the mind map. Preserve graph navigation and keyboard access.
- [x] **QA-15-06 · Branch context and visible prompt.** Inspect a nested conversation and Explain request for the exact selected passage, latest user prompt and ordered history along its root-to-branch path. Exclude siblings and later ancestor turns.
- [x] **QA-15-07 · Inspect the request body.** From a submitted turn open its request payload, distinguish hosted and mock requests, and verify credential-free inspection after restart.
- [x] **QA-15-08 · Rename conversations.** Right-click a conversation, rename it, and verify its Explorer label, open tab, bookmark and children after restart. Check cancel and delete.
- [x] **QA-15-09 · Choose a forest from Home.** Launch to a folder chooser page, open a forest, return Home, resume it or choose a different folder. Verify the recent forest and saved work after restart.

### Iteration 01 · Windows host feasibility

The integration lead owns `DB-001`, the Electron launcher and dependencies, and the host comparison for `DB-005`. The workbench workstream owns `DB-002`. The contracts and fixtures workstreams own `DB-003` and `DB-004`, respectively. Each workstream has its own files. The review starts after integration.

| Task | Expected workflow and acceptance evidence |
| --- | --- |
| `DB-001` | On Windows, select Markdown, open and collapse the task chat, and request and refine two edits. Verify read-only behavior in both views during requests, individual acceptance, undo, keyboard focus, and editing after a failed or canceled request. |
| `DB-002` | Open fixture files and chats from Explorer and Mind map. Move a tab, resize a split, restart, and check restored layout at narrow and scaled Windows sizes. |
| `DB-003` | Read the same portable forest records after copying the fixture to another path. Validate chat lineage, anchors, revisions, settings, permissions, and deterministic request and response fixtures. |
| `DB-004` | Provide selectable, two-column, and mixed scanned PDFs, repeated quotes, a math cheatsheet, fault scenarios with expected outcomes, and the Windows verification matrix. |
| `DB-005` | Compare both integrated spikes with the VS Code research. Record the host decision after the interaction, distribution, and independent review evidence is available. |

### Iteration 02 · Recovery and accessibility

The integration lead owns the changes to the first desktop build. An independent reviewer verifies the fixes and retests the Wave 0 workflows.

| Task | Expected workflow and acceptance evidence |
| --- | --- |
| `QA-01-01` | Launch with truncated layout JSON and observe the default layout with a recovery message. Change the layout and verify it restores on restart. |
| `QA-01-04` | Change text covered by a pending proposal and read the recovery instruction. Verify the overlapping proposal stays blocked, a separate proposal is still available, and refining uses the current text. |
| `QA-01-05` | Navigate to Mind map nodes with the keyboard and inspect the accessible relationship type and linked node names. Verify the same node activation still works. |

### Iteration 03 · Markdown edit integrity

The integration lead owns the text editing and layout fallback fixes. The independent review compares the full document before and after native typing and checks that the layout fallback opens Explorer.

| Task | Expected workflow and acceptance evidence |
| --- | --- |
| `QA-02-01`, `QA-01-04` | Type inside and beside a pending proposal in each view. Compare both full documents with the expected text after typing, discard, and unrelated acceptance and undo. Verify the affected edit stays blocked and a refinement uses the changed document. |
| `QA-02-02` | Open a version 1 layout whose saved Explorer is closed and dock grid is invalid. Verify both default groups, an open Explorer, and a visible recovery message. |

Add a row after every review. Record blocked checks and open follow-up IDs with the report. Keep full evidence in the linked report.

| Iteration | Build and task IDs | Independent report | UI/UX | Functionality | Code quality | Overall | Follow-ups and blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Electron 45.6.0 over `16fa0a0`, `DB-001` through `DB-005` | [Windows host review](research/review/iterations/01-windows-host-spikes.md) | 6.0 | 4.0 | 6.5 | 5.5 | `QA-01-01` through `QA-01-05`. Actual elevated Windows scale, Narrator, and other input configurations tracked in `DB-050`. |
| 02 | Electron 45.6.0 over `16fa0a0`, `QA-01-01`, `QA-01-04`, `QA-01-05` | [Recovery and accessibility review](research/review/iterations/02-recovery-and-accessibility.md) | 6.5 | 3.5 | 6.5 | 5.5 | Closed `QA-01-01` and `QA-01-05`. Open `QA-02-01` and `QA-02-02`. `QA-01-04` needs the text integrity fix. `QA-01-02` and `QA-01-03` carry forward. |
| 03 | Electron 45.6.0 over `16fa0a0`, `QA-02-01`, `QA-02-02`, `QA-01-04` | [Markdown edit integrity review](research/review/iterations/03-markdown-edit-integrity.md) | 6.5 | 4.5 | 7.0 | 6.0 | Closed all three assigned findings. `QA-01-02` and `QA-01-03` carry forward. Actual elevated Windows scaling remains in `DB-050`. |
| 04 | `DB-014` desktop appearance | [Appearance review](research/review/iterations/04-appearance.md) | 7.0 | 5.0 | 7.0 | 6.3 | Theme switching, restart persistence and compact keyboard controls passed. Cross-forest verification awaits `DB-010`. |

### Next increment · Forest foundation

Start `DB-010`, `DB-011`, and `DB-012` from the Wave 0 contracts and Electron decision. Include keyboard split resizing (`QA-01-02`) in `DB-010` and integrate the disposable forest build at `DB-013`. Keep the narrow PDF zoom check (`QA-01-03`) with `DB-020`.

### Iteration 05 · Portable forest foundation

The store, model jobs, and workbench workstreams own DB-011, DB-012, and DB-010 respectively. The lead integrates the trusted host, per-forest layout, folder picker, and restart flow for DB-013. Verify persisted questions and answers in a disposable forest, folder switching in both themes for DB-014, and keyboard split resizing for QA-01-02. Run the Windows smoke suite and an independent review before marking acceptance.

[Independent review](research/review/iterations/05-foundation.md) scored UI/UX 7.2, functionality 5.8, and code quality 7.5, for 6.8 overall. The packaged native test verified layout restore on both axes and cross-forest theme persistence. DB-010 awaits verification of QA-05-01.

### Iteration 06 · Integrated research and writing

The reader workstream owns DB-020 through DB-023, notes and native research-loop verification. The store and discovery workstream owns DB-027 and DB-033 through DB-036. The jobs workstream owns retrieval, search permissions and evidence. The lead integrates real Markdown writing, provider settings, packaging, QA-05-01 and host commands. Exercise saved source and branch jumps, scanned regions, safe Markdown writes, cheatsheet links, approved scope and packaged restart. Live DeepSeek verification requires an authorized key and public fixture. This environment has no DEEPSEEK_API_KEY configured.

[Iteration 06 review](research/review/iterations/06-integrated.md) scored UI/UX 7.8, functionality 7.7, and code quality 7.7, for 7.7 overall. Its packaged public-paper and scanned-region workflows passed, including the prior source-return and narrow-layout checks. Discovery and evidence acceptance also use the native discovery and permission smoke suites and their store tests. Live verification and physical configurations remain open.

### Iteration 07 · Host cancellation and recovery

The lead owns QA-06-01, QA-06-02, interrupted work, concurrent forest ownership, and release verification. Test the installed-directory build with a fixture transport held open through cancellation and verify both on-disk versions after an external change. Exercise a second process, forest copy, return links, and pending edits before independent review.

[Iteration 07 independent review](research/review/iterations/07-release.md) scored the packaged build 8.1 overall. Both prior high-severity issues passed native verification. The remaining medium findings concern real graph relationships and rapid navigation away from a newly submitted question.

### Iteration 08 · Keyboard graph navigation and background reading

The discovery change exposes both graph endpoints. The reader workstream preserves the active document when a chat receipt arrives and exercises recovered Markdown anchors. Verify a keyboard-opened cheatsheet relationship and the unread marker after immediate navigation. Recheck the release package, forced interruption, forest relocation, and the outstanding environment-dependent tasks.

The public-paper release smoke passed against a freshly extracted ZIP on this Windows host. It verified the note, nested branch, cheatsheet, refinement, partial acceptance and undo, copied-forest source link, concurrent writer refusal, recovery sibling, shutdown prompt, forcibly terminated question, and successful in-place retry. DB-024 and DB-051 also use the fault tests in the store and jobs suites. The reader smoke verified source relocation with repeated Markdown excerpts, ambiguity feedback, and keyboard navigation of a relative PDF link.

Live provider verification for DB-040, DB-041, DB-046 and DB-054 requires an authorized DeepSeek key and billable public-fixture request. [Provider evaluation](research/review/provider-evaluation.md) records the candidates, transport evidence, and outstanding measurements. DB-050 still needs the physical Windows accessibility and display matrix. DB-052 has passed same-host relocation to another directory and clean profile, including copied records, settings, links and PNG bytes. A second Windows machine is unavailable. The DB-053 archive runs from a clean extraction without development tools. Separate clean-OS verification and its DB-046 dependency remain open.

[Final candidate review](research/review/iterations/08-release-candidate.md) scored UI/UX 8.3, functionality 8.2, and code quality 8.5, for **8.3 overall**. Both iteration 07 findings passed on the corrected package. **44 of 51** items have acceptance evidence. The seven open rows are DB-040, DB-041, DB-046, DB-050, DB-052, DB-053 and DB-054. The Windows x64 distribution is `desktop/release/Drawbridge-HGZ3ru.zip` (SHA-256 `C8908D0B26F5BCEBC17653F2416346AFD14ED901A6E65E9CC91A46C5B8C2A561`). All 134 archive entries containing files matched the reviewed directory byte for byte.

### Iteration 10 · First-launch beta review and real workbench

Review the frozen current application against QA-09-01 through QA-09-09 as a first-time user. Then integrate the production workbench shell, Markdown context action, test response sequence, and chat composer. Exercise the example PDF through the same reader and persisted store used for user folders. Repeat the independent review on a newly packaged build.

[First-launch beta review](research/review/iterations/10-beta.md) scored UI/UX 4.0, functionality 5.5 and code quality 7.0, for **5.5 overall**. The reviewer reproduced the static first-run Markdown, chat and PDF paths and verified actual saved edits and follow-ups in a separate forest. QA-09-01 through QA-09-09 track the findings and requested fixes.

DB-040, DB-041 and DB-046 passed on the packaged app. Two authorized DeepSeek Flash requests verified a scanned chart answer and a working citation back to the public paper. See [measured latency, usage and cost estimates](research/review/provider-evaluation.md#packaged-live-results-on-2-december-2026).

### Iteration 11 · Packaged workbench verification

- [x] **QA-11-01 · Conversation status.** Converting a newly submitted chat into a saved conversation announces “Conversation started”. An intentional close announces the chat title and closure. Independently retested through Electron MCP.
- [x] **QA-11-02 · Example paper.** The optional example now opens the original reading guide *Returning to a source*. Its filename, opening page and footer were inspected on a fresh profile. The synthetic two-column PDF remains available for regression testing.

- [x] **QA-11-03 · Discovery icons.** Search, Library and Mind map now have distinct line icons. The reviewer inspected both themes and opened each view on the final package.

[Corrected workbench beta review](research/review/iterations/11-workbench-beta.md) scored **8.5/10** overall (UI/UX 8.4, functionality 8.6, code quality 8.5). All nine user findings and all three reviewer follow-ups passed. **59 of 63** checklist items have acceptance evidence. Four Windows release checks remain open below.

The final Windows archive is [Drawbridge-xqg6WR.zip](desktop/release/Drawbridge-xqg6WR.zip), SHA-256 `56E3F63BBB4A1A3C3FD6A0D206270A6F07DEC0E82BD485B634EBABC425570DEC`. All 134 archived files matched the packaged directory after extraction. The extracted app passed the public-paper research loop, cheatsheet, selective edits, copied-forest links, concurrent-writer protection and interruption/retry checks. The same extraction also passed the first-launch, Markdown, chat and PDF-reader suites, including restored split height and exact branch jumps. The archive excludes credential files and runtime logs. [Release test](desktop/scripts/release-smoke.mjs)

| Open task | Evidence on this installation | Acceptance still needed |
| --- | --- | --- |
| DB-050 | Light/dark, native keyboard and mouse, 800 × 600 chat, 150% emulated scale, split resizing and graph navigation | Physical display matrix, Narrator and Windows contrast themes |
| DB-052 | A populated forest was copied and reopened at a different path with a fresh profile | Repeat the move and verify saved data on a second Windows machine |
| DB-053 | Standalone ZIP launched from clean extraction and passed the release workflow | Install and launch on a clean Windows installation |
| DB-054 | Packaged research loop, two live Flash requests, independent review and archive verification | Release sign-off depends on DB-050, DB-052 and DB-053 |

### Iteration 13 · Conversation and selection beta review

The [independent pre-change review](research/review/iterations/13-independent-workbench-review.md) tested the [user's feedback](research/review/iterations/12-user-workbench-review.md) on Drawbridge-xqg6WR. It scored UI/UX 6.4, functionality 6.9 and code quality 7.4, for **6.9 overall**. QA-12-01 through QA-12-09 are the implementation checklist.

- [x] **QA-13-01 · PDF evidence word boundaries.** Preserve word boundaries across PDF text items and wrapped lines in model input and the evidence view. Verify the citation still returns to the exact source span.

### Iteration 14 · Conversations and saved passages

The updated workbench nests source and anchored conversations, notes and highlights in Explorer. Packaged native checks covered passage and item deletion, previewing affected descendants, canceling, preserving a sibling, deleting a standalone chat and reopening the forest. Enter sends a single message and Shift+Enter keeps a line break. Markdown, code and inline/display math render in the answer; a branch across formatted words returns to the same selection after restart. Chat, PDF and Markdown saved passages expose hover previews. Clicking away clears the transient selection. The new research scope and chat details controls were exercised beside a PDF at a 303-pixel pane width.

The lead verified the default key-only settings flow and both authorized public-paper messages through the hosted Flash model, including the persisted model after restart and an exact citation return. The whole-source retrieval regression verifies readable line boundaries alongside the original citation offsets. [Provider results](research/review/provider-evaluation.md#retest-of-the-users-key-setup) · [Chat regression](desktop/scripts/chat-smoke.mjs) · [Reader regression](desktop/scripts/research-loop-smoke.mjs) · [Evidence tests](desktop/src/evidence/research.test.ts)

The Windows x64 archive is [Drawbridge-jfeneL.zip](desktop/release/Drawbridge-jfeneL.zip) (SHA-256 `D6796D46E1AB1B129E18663FA23EB3000A70553B51C914A8C0539FD76FFA905A`). All 134 extracted files matched the packaged directory. The four outstanding release checks remain DB-050, DB-052, DB-053 and DB-054, with their environment requirements in the iteration 11 table.

- [x] **QA-14-01 · Accessible Explorer conversation descriptions.** Expose the source, anchored or standalone type, plus bookmark and unread status, to assistive technology. Keep the conversation title as its accessible name. Verify a bookmarked anchored conversation on the corrected package.

The [independent post-change beta review](research/review/iterations/14-conversations-and-passages.md) scored UI/UX 8.7, functionality 8.7 and code quality 8.4, for **8.6/10 overall**. The reviewer verified the corrected Chromium accessibility descriptions in jfeneL. All nine user-review items and both newly reported independent findings are closed. **70 of 74** checklist items are complete. The TypeScript check and all 26 unit and integration tests passed.

### Iteration 16 · Selection, prompts and forest navigation

- [x] **QA-16-01 · Visible words in Markdown Preview prompts.** The independent reviewer selected “north bed dried” across bold and plain text. Explain sent `north bed** dried`. Send the visible passage to the model, keep its original Markdown offsets for source return, and verify the prompt, request body and source link after restart.
- [x] **QA-16-02 · Revisit a saved passage in Markdown Preview.** Saving a note put it in Explorer, but its passage had no visible marker, hover preview or right-click action. Verify highlighting, note preview, context actions and persistence across formatted text after reopening the forest.
- [x] **QA-16-03 · Show controls for the active Markdown view.** Preview advertised an editor-only task shortcut and exposed Split editor and Suggest while the editors were hidden. Show the appropriate passage help in Preview and restore the editing actions in Edit.

The [iteration 15 checklist](#iteration-15-user-review) records the nine changes from the user review. Native tests at 800 × 600 and 150% scale verified that a PDF selection and a blank note leave the toolbar in place. Right-clicking a passage in rendered Markdown saved a typed note and started a chat with the exact quote and typed question. The PDF evidence test monitored the host and renderer for missing font warnings while submitting a question and following its citation. [Workbench tests](desktop/scripts/smoke.mjs) · [Reader tests](desktop/scripts/research-loop-smoke.mjs) · [Evidence tests](desktop/src/evidence/smoke.mjs)

The local mock displayed headings, lists and typeset inline and display math. The DeepSeek adapter was exercised with a local test transport. Its captured JSON matched the request inspector and survived restart. A bookmarked parent conversation was renamed with a child open, then reopened with its bookmark, branch link and saved request intact. The branch tests also checked that siblings and later ancestor messages were absent from the prompt. Home opened and switched forest folders, and the map supported keyboard navigation after the lower controls were removed. [Chat tests](desktop/scripts/chat-smoke.mjs) · [Branch history tests](desktop/src/jobs/forest-jobs.test.ts) · [Map tests](desktop/src/discovery/smoke.mjs)

The [Windows x64 ZIP](desktop/release/Drawbridge-LvwO62.zip) has SHA-256 `6F0C3D577AEA6345A829E8BA80E6B1818D0305E27CE8B41D340B777ECF9AB400`. All 211 extracted files matched the packaged directory. The extracted executable passed the workbench, reader, chat, evidence, discovery and release workflows. TypeScript and all 27 unit and integration tests passed. No billable provider requests were made in this iteration. [Release workflow](desktop/scripts/release-smoke.mjs)

The [independent Electron MCP review](research/review/iterations/16-selection-and-context.md) scored the first candidate 7.8/10. On the corrected package the reviewer repeated the three Markdown Preview checks twice with fresh forests and a process restart. UI/UX scored 8.8, functionality 8.8 and code quality 8.5, for **8.7/10 overall**. All nine user-review items and three independent findings passed. **82 of 86 checklist items are complete.** DB-050 still needs physical Windows display and accessibility checks, DB-052 needs a second Windows machine, DB-053 needs a clean Windows installation, and DB-054 depends on those results.
