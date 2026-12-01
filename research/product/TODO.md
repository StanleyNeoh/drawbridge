# Drawbridge delivery backlog

Task IDs are stable. A dependency is the earliest task that must be complete before this task can pass acceptance. Tasks can be developed concurrently where the dependency concerns final verification. An open box marks work still to do on the product. A half-filled circle marks tasks with implementation or fixture work underway and acceptance still open. The consultant spike supplies evidence for some cases and does not close production tasks. Requirement and decision IDs come from the [PRD](README.md). Future items have their own milestone.

**Development update · 2 December 2026.** The root extension runs the passage-to-question workflow with adjacent chat tabs and a local simulated answer. The automated checks cover saved source jumps, ordinary follow-ups, concurrent readers and recovery after the writing process exits. Windows workbench validation, the Secondary Side Bar and answer-text branching remain on the M1 backlog. [Run the extension](../../README.md) · [Fixture and verification record](../../test/README.md)

## M0 · Decisions and verification fixtures

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ◐ DB-001 | Select first pilot audience and Windows/VS Code support matrix. Record clean-profile VS Code versions, Windows architectures, hard dependency minimum, and handling for remote, multi-root and unsupported folders. Publish the tested minimum after the Windows gates. | — | W1, D1, A1 |
| ◐ DB-002 | Turn consultant Windows smoke steps into a reproducible fixture checklist. Include a real public paper, a multi-column paper, mixed scans, repeated quotes, sections spanning pages, and numbered front matter. Record Windows/VS Code/Electron versions, display scales and fixture hashes. | — | W1, W4, R1, R2, R7 |
| ◐ DB-003 | Prepare portable-project and fault fixtures. Include Unicode and spaces, case-only rename, duplicates, source deletion/replacement, in-root moves, external PDFs, junction escape, two writers, interrupted write, unread-state restoration and second computer. | — | W3, W4, L1, L5, L8 |
| ☐ DB-004 | Define the settings precedence and effective-permission matrix with deny, allow once, carry, grant override, exclusions, explicit declines and revocations. Record the decision for each before coding the policy. | — | R5, R6, L2, L3, D8 |
| ☐ DB-005 | Adopt or revise the proposed release behavior for shutdown. Disclose available running status, cancel, best-effort provider abort and retry; document absence of a conditional prompt in stable VS Code. | — | W4, D3 |
| ☐ DB-006 | Own the research and decision register. Discuss one decision at a time and record what works, alternatives, concrete risks and how to verify them. Keep unresolved decisions visible alongside the brainstorm. | — | D1–D8 |
| ☐ DB-007 | Build the public PDF quality evaluation corpus and gold spans from the consultant plan. Cover selection, section, cross-page, nested-branch, cross-document and unanswerable questions. Record evaluator rules, visual-only diagnostics and privacy/latency/cost measures before comparing models. | DB-002 | A1, R4, R7 |
| ☐ DB-008 | Choose evaluation contenders for local, hosted and hybrid deployments. Record provider terms, audience eligibility, supported geography, transfer and retention settings, setup, costs and runtime hardware. Confirm only approved public fixtures go to evaluation providers. | DB-001, DB-007 | A1, D4 |

## M1 · Deterministic research loop on Windows

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ◐ DB-010 | Scaffold the production extension with the native workbench, Explorer, commands and read-only PDF custom editor. Select a local project folder, directly open nested PDFs and explain unsupported contexts. | DB-001 | W1, L1 |
| ◐ DB-011 | Define versioned project records and relative IDs for resources, annotations, quotes, trees, answers, attempts, bookmarks and settings. Commit a minimal fixture, reopen it and confirm prior records survive migrations. Use atomic writes and detect ownership before opening writable storage. | DB-003 | L1, L4, W4, D6 |
| ◐ DB-012 | Render with a bundled PDF.js build and worker, isolate webview resource access and handle PDF open/render errors. Verify every page in mixed PDFs can be read and the selection notice only appears on pages lacking selectable text. | DB-010, DB-002 | R1 |
| ◐ DB-013 | Add a page index and zoom, including split views with per-view position. Capture a line or multi-line passage locally before moving focus. Save quote, page, revision, offsets and disambiguating context and restore geometry at current zoom. | DB-011, DB-012 | R2, R3 |
| ◐ DB-014 | Start a tree from a PDF selection or empty composer. Save source excerpt for selection roots, mark its location and expose **Jump to passage**. Preserve reader location while opening or sending from the composer. | DB-010, DB-011, DB-013 | R3, L4, L6 |
| ◐ DB-015 | Provide fake model adapter with controllable latency, citations, completion, failure and cancellation. Commit the question before dispatch and stream without blocking or requiring an open chat tab. | DB-011, DB-014 | W4, A1, R3 |
| ◐ DB-016 | Prototype both native chat placement surfaces with shared state. Support reveal in the chosen location, whole-view movement and independently draggable editor tabs. Keep Explorer and PDF visible in the clean default. | DB-010, DB-014 | W1, W2, D2 |
| ☐ DB-017 | Persist stable answer versions and canonical selectable answer text for Markdown and pending completion. Select exact sentence, paragraph or span, including across formatted content; retain selection text in a new composer. | DB-011, DB-015 | B1 |
| ☐ DB-018 | Create a child thread and snapshot inherited history through the source answer. Add ordinary follow-ups and nested children. Fixtures prove later parent turns and siblings do not leak into the model input and regular follow-ups keep thread identity. | DB-017 | B2, L4 |
| ☐ DB-019 | Implement native collapsible branch tree and source markers with exact parent-answer jumps. Reopen chats in the intended surface and navigate both ways to PDF and answer anchors. | DB-013, DB-016, DB-018 | W1, R3, B3, L6 |
| ◐ DB-020 | Implement running/cancel status, abandoned-attempt recovery, in-place retry, and stale event protection. Kill/reload a session after accepted submit and verify **Interrupted**, original question/anchor, a single new attempt on repeated Retry and preservation of existing answer versions. | DB-005, DB-011, DB-015 | W4 |
| ☐ DB-021 | Run the early end-to-end Windows loop using a real paper and fake adapter. Verify selection, keep reading, branch, close and reopen, exact jumps, zoom, split and reload. Capture observed results and reproduce any failures before advancing anchor-dependent features. | DB-012–DB-020 | W1–W4, R1–R3, B1–B3, A1 |
| ☐ DB-022 | Run the first layout usability round with both native placements and a lower-panel fallback. Test clean and relocated/hidden views, mouse and keyboard move/reopen, usable PDF and composer width, focus and restoration. Record default and tab scope. Add custom docking work only if the study exposes a repeatable problem across native options. | DB-016, DB-021 | W1, W2, D2 |

## M2 · Evidence, model and policy

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ☐ DB-030 | Derive versioned extraction, geometric ordering, paragraph/section ranges, auditable page/line and evidence IDs. Cover columns, hyphenation, ligatures and page label differences. Preserve reportable context and the scanned-page set; exercise known unsupported layouts with an explicit gap state. | DB-012, DB-013, DB-021 | R1, R4, R7, D6 |
| ☐ DB-031 | Implement local evidence lookup and selection-plus-paragraph defaults. Add reader scope choices and bounded model-driven expansion to section and source PDF. Verify model requests cannot exceed a selected scope or loop indefinitely. | DB-030 | R4, A1 |
| ☐ DB-032 | Implement project settings and AI-search resource scope tree. Permit narrowing all eligible in-root PDFs by file or subfolder. Inspect inclusion for nested, newly added, moved, removed and junctioned paths. Enforce filtering before cross-document ranking. | DB-004, DB-011, DB-030 | L1, L2, R6 |
| ☐ DB-033 | Implement chat-tree settings and effective-state UI. Confirm overrides take precedence, clearing restores project settings and inspecting or revoking a carried grant reports remaining project grants accurately. Merge simultaneous changes without losing unrelated settings. | DB-032 | L3, R5, R6 |
| ☐ DB-034 | Implement cross-PDF ask with all three choices, plus existing project/tree authorization. Verify decline blocks reads, once applies to the question, carry reaches branches of that tree and never grants other trees, and exclusions and revocation apply to later requests. | DB-031–DB-033 | R6, L3 |
| ☐ DB-035 | Choose an exact-query web adapter and verify terms for retention, URLs/snippets, credentials and provider data handling. Pin decision with fixture tests and a small live sanity run using allowed queries. | DB-008 | R5, R7, D5 |
| ☐ DB-036 | Add editable web approval and automatic project/tree setting. Intercept outgoing requests and assert edited bytes reach the adapter, declined queries never dispatch, multiple differing queries receive separate prompts in Ask mode, and executed queries appear in provenance. | DB-033, DB-035 | R5, R7 |
| ☐ DB-037 | Add direct hosted adapter, protected credentials, data disclosure, bounded context, timeout/quota feedback and usage accounting. Inspect outgoing payloads and error logs for absence of full PDFs, absolute paths, excluded snippets, search secrets and provider keys. Validate model functionality with public fixtures. | DB-008, DB-015, DB-031, DB-034 | A1, W4, R4, D4 |
| ☐ DB-038 | Build app-controlled citation verification and navigation. Reject unresolved IDs and invalid web URL schemes before display. Test each correct PDF jump, visible unavailable source state and original web URL opening. | DB-019, DB-030, DB-036, DB-037 | R7, L5 |
| ☐ DB-039 | Persist per-answer node provenance and expose it from chat. Show actual page/line ranges supplied, scanned pages examined and skipped in scope, claim citations, and executed queries separately. Check multiple retrieval calls, missing evidence and denied reads against transport fixtures. | DB-030, DB-034, DB-036–DB-038 | R7 |
| ☐ DB-040 | Test permission and outbound boundaries with controlled transport, hostile evidence text, revocations during work, out-of-root paths, exclusions, and provider switching. Confirm app retains policy authority at every network and retrieval call. | DB-034, DB-036–DB-039 | R4–R7, L1–L3, A1 |
| ☐ DB-041 | Compare hosted/local/both on gold and real app retrieval. Record grounded quality, citations, abstention, latency, setup, Windows RAM/VRAM, cost and transfers. Run an offline local sanity check after model installation. Select pilot deployment and explicitly schedule or defer a supported local mode. | DB-007, DB-008, DB-037–DB-040 | A1, D4 |
| ☐ DB-042 | Validate abort, timeout, quota, retry, stale completions and metering for the selected backend. Apply the partial text decision and make errors and estimated pending status observable. | DB-020, DB-037, DB-041 | W4, A1, D3, D7 |

## M3 · Reading retention, library and accessibility

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ☐ DB-050 | Persist page bookmarks and passage annotations. Open the correct page/quote after a restart or copy. Verify editing or deletion rules and avoid deleting a chat root anchor when removing a separate note. | DB-011, DB-013 | R2, L1, D7 |
| ☐ DB-051 | Map project resources on rename, move, replacement and deletion. Verify unique digest rebinding, duplicate disambiguation and unavailable status when identity cannot be proven. Keep original quote and full chat accessible. | DB-003, DB-011, DB-013 | L1, L5 |
| ☐ DB-052 | Group exact matching root anchors into counted markers and render distinct markers for overlapping ranges. Open the intended question, emphasize only its selected anchor on selection and make counts and choices keyboard-accessible. | DB-014, DB-019, DB-051 | L6 |
| ☐ DB-053 | Implement AI title generation and manual rename. Allow a usable local fallback title when generation cannot run and never overwrite a user edit with a delayed response. Verify all views and indexes update. | DB-014, DB-037 | L4, D7 |
| ☐ DB-054 | Add branch labels and bookmarks accessible from the tree root. Reopen from the root after restart and navigate to exact branch/passages without changing IDs or parent references. | DB-018, DB-019 | B3 |
| ☐ DB-055 | Implement persistent notifications/unread. Generate one completion announcement without stealing focus or scroll, show unread on marker/tree/open tabs, and clear all indicators only when the answer is opened. Test reader navigation and more than one completed answer on one marker. | DB-016, DB-019, DB-020, DB-052 | W3 |
| ☐ DB-056 | Index and search titles, opening questions, source excerpts and all messages including nested branches. Confirm current-resource and project scopes, true branch-message destinations and usable snippets. Support rebuild on project copy or interrupted indexing. | DB-011, DB-018, DB-051, DB-053 | L7 |
| ☐ DB-057 | Build collapsible grouped search results and all requested filters. Compare Resource, Match type and unavailable-source predicates independently and together. Verify grouped snippets open exact destinations even when root PDF is gone. | DB-051, DB-056 | W1, L7, L8 |
| ☐ DB-058 | Create saved chat folders and support moving, renaming and reopening trees in them. Confirm folder moves preserve IDs, anchors, branch links and result destinations, and expose a recoverable flow for folder removal. | DB-011, DB-053, DB-056 | L9 |
| ☐ DB-059 | Complete Windows file operations and writer coordination. Verify atomic updates, read-only/corrupt-store behavior, recovery after abrupt termination, and two windows on one project without interrupting live work. If a single writer is supported, enforce it and provide a recoverable secondary-window state. | DB-011, DB-020, DB-051 | W4, L1, L5, D6 |
| ☐ DB-060 | Run portable-folder acceptance on a second Windows computer with different absolute path. Reopen PDFs, annotations, bookmarks, trees, source and branch links, permissions, saved folders and search, with zero copied secrets. Confirm missing provider setup affects only new requests. | DB-050–DB-059 | L1, W4 |
| ☐ DB-061 | Pass keyboard-only and screen reader tasks across PDF, native view/tree, editor tabs, settings, approvals, search and errors. Verify focus, accessible names, target visibility, zoom, dark/light/high-contrast and notification discoverability without relying on color alone. | DB-022, DB-036, DB-054–DB-058 | W1–W3, R2, R3, R5, R6, B3, L2, L3, L7, L8 |

## M4 · MVP release verification

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ☐ DB-070 | Run a final Windows test matrix for the packaged extension with real evidence and model. Repeat PDF selection; concurrent reading; claim-level answer selection; nested branches; project reopening; source and citation jumps; movement and recovery. Record actual builds, fixtures and failures. | DB-021, DB-022, DB-041, DB-042, DB-060, DB-061 | W1–W4, R1–R7, B1–B3, L1 |
| ☐ DB-071 | Stage a comparative pilot of the same durable research loop in Drawbridge and strongest alternatives. Record completion, time, ability to reopen exact linked passages, branch usefulness and provider/setup friction. Assess launch scope against evidence without assuming exclusivity. | DB-022, DB-070 | W1, R3, B2, B3, L1, A1 |
| ☐ DB-072 | Verify each in-scope PRD ID against its mapped acceptance fixture, sign off open decisions and publish installation, setup, portability and known platform/backend limits. Scope changes need explicit product signoff. | DB-040–DB-042, DB-059–DB-061, DB-070, DB-071 | All MVP requirements and decisions |

## Future milestones

| Task | Work and acceptance | Depends on | Trace |
| --- | --- | --- | --- |
| ☐ DB-090 | Evaluate OCR engine, data flow and performance. On scanned/mixed PDFs add selectable OCR, annotations and anchored chats, preserving old extractable spans or showing a valid migration outcome. Treat as the highest-priority future format capability. | DB-030, DB-051 | F1 |
| ☐ DB-091 | Add context-menu copy for branch/selection references and paste in a main-thread follow-up. Verify branch and exact excerpt open after a restart or portable copy. Define unavailable references clearly. | DB-018, DB-019, DB-060 | F2 |
| ☐ DB-092 | Select next resource format based on evidence. Prototype extract/render/anchor adapter, define selectors and verify no loss of existing PDF or project behavior. | DB-070 | F3 |
