# Iteration 06 · Integrated research and writing

Independent reviewer `integrated_review` tested the working tree over `07170c6` on 2 December 2026. The frozen Windows x64 package was `desktop/release/Drawbridge-DHVbmy/Drawbridge.exe`. Its renderer SHA-256 was `70da8e9f130ba8cea082857fab527b92af188d14a3cce8d5c5038eb0210434be` and its host services SHA-256 was `dd07685ff659d66cd7098287d0f7f07803fc7ac437e91270bbc164558239893e`. The test host reported Windows build 26300, with Electron 45.6.0, Chromium 156.0.8078.114 and a 1× primary display. [Previous review](05-foundation.md) · [Delivery requirements](../../CONTEXT.md#product-goal)

## Verified workflows

- From `desktop`, `bun run check` and `bun test` passed. The suite ran 23 tests, including stale writes, replacement and ambiguous PDF identities, forest copies, serialized conversations, late replies after cancellation, scoped grants and revocation, edited and denied queries, and evidence validation. The PDF extractor emitted two standard-font configuration warnings during mixed-scan coverage. The checked extraction case passed.
- `bun run smoke:release release/Drawbridge-DHVbmy/Drawbridge.exe` passed against the frozen executable in clean temporary profiles. The reviewer opened the public *Attention Is All You Need* paper, selected words in its abstract, saved a note, asked a question, branched from an answer, rasterised the branch, requested and refined two disjoint edits, accepted one, undid it and started a separate cheatsheet tree. After copying the folder, the generated Markdown link reopened the source chat. The model for this run was the local deterministic mock. [Packaged workflow](../../../desktop/scripts/release-smoke.mjs)
- A separate run of the reader harness used the frozen executable and disposable copies of `two-columns.pdf` and `mixed-scan.pdf`. It passed repeated-text selection, exact parent and PDF jumps, 200% zoom, page bookmarks, notes, image-region selection and the mock's explicit image capability message. Horizontal resizing produced a 478-pixel active group. Vertical resizing produced 259 pixels and restored at 259 pixels after process restart. Narrow horizontal scrolling reached the other column. This verifies the narrow-reader issue QA-01-03. [Reader workflow](../../../desktop/scripts/research-loop-smoke.mjs)
- A separate packaged run closed QA-05-01. After a whole-file question was submitted on `readings/growth-strategy.md`, its source button opened that exact Markdown document. The route also worked after an application restart. A new standalone conversation had zero source-link controls.
- The research policy suite exercised authorization before additional file reads, per-tree grants, revocation, automatic and repeated searches, and approved query text. Discovery tests covered library organization, source links and derived map edges after copying a forest. Implementation-side native tests additionally exercised Wikipedia search approval UI, a citation jump, exact search-result activation and graph navigation. The unit tests ran independently in this review. [Evidence tests](../../../desktop/src/evidence/research.test.ts) · [Discovery tests](../../../desktop/src/discovery/discovery.test.ts)

## QA-06-01 · High · Cancel leaves a Markdown model request running

In a real forest editor, start a task proposal against a delayed model, then choose **Cancel request**. The renderer unlocks the document and suppresses the eventual result. Inspection of the frozen main process shows the host creates a fresh abort controller for that dispatch, with no exposed request ID or cancel path. The paid model transport can continue processing the document until completion or timeout. The normal window-close active-job check only covers conversation jobs. This affects DB-030, DB-040 and shutdown recovery. [Markdown task controller](../../../desktop/src/markdown/index.ts) · [Forest IPC](../../../desktop/src/host/forest-ipc.cjs)

Give each dispatched proposal a session-scoped host controller. Cancel it on the user's action and confirmed shutdown. Verify the host-side transport receives an abort, a late result stays suppressed and a subsequent refinement succeeds. A delayed transport fixture can prove these properties without a key.

## QA-06-02 · High · Switching forests drops a draft after a write conflict

In the frozen app, open `readings/growth-strategy.md`, replace the file externally with `# External update`, then type an additional character in its open editor. Drawbridge reports **Unsaved Markdown**. Open another forest and return. The editor shows only the external update. The local unsaved character and preceding local draft have disappeared. The write protection correctly preserved the external file. The ordinary switch still disposed the only editable copy of the local draft. [Workbench autosave and disposal](../../../desktop/src/workbench/real.ts)

Keep failed or pending draft state recoverable across a panel close, forest switch, and window close. Give the reader an explicit save-copy or discard path and preserve both versions until the decision. Verify all three transitions, a successful retry, and a restart after recovery. This affects DB-025, DB-031 and DB-051. This issue takes priority over the remaining UI polish.

## Coverage limits

No authorized DeepSeek key was available. Live reply quality, request latency, image interpretation, billing, and actual model citation behavior remain unverified under DB-040, DB-041, DB-046 and DB-054. Model transport fixtures exercised success and error handling. The installed-directory executable launched from an empty profile. A second physical Windows machine, a clean Windows installation, Narrator, physical high-DPI displays and high-contrast mode were unavailable in this run. Relocation was exercised between directories and profiles on one host. Full release acceptance, larger-forest visual readability and hardware coverage remain open.

## Scores

| Area | Prior | Current | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 7.2 | 7.8 | Exact jumps, source return, compact controls and narrow reader resizing worked. Failed draft recovery and physical accessibility coverage constrain the score. |
| Functionality | 5.8 | 7.7 | The packaged PDF-to-cheatsheet loop and scanned-region workflow passed. Live model behavior, complete cancellation and conflict recovery remain open. |
| Code quality | 7.5 | 7.7 | Typed persisted records, scope tests, revision checks and packaged regression coverage improved. Job cancellation ownership and the draft disposal path need correction. |
| Overall | 6.8 | **7.7** | Arithmetic mean of 7.8, 7.7 and 7.7, rounded to one decimal. |

The next review should reproduce both high-severity cases on the next frozen build and rerun the public-paper and scanned-region regressions. No out-of-scope feature requests were introduced.
