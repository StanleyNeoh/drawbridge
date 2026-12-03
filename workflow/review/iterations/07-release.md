# Iteration 07 · Cancellation and draft recovery

Independent reviewer `release_review` tested the frozen Windows x64 package `desktop/release/Drawbridge-vUjLzG/Drawbridge.exe` on 2 December 2026. The working tree was based on `07170c6`. The renderer SHA-256 was `C7E69D445ADC1DA7CAFE449C4B967C554C4C3EBD54F064E540501D9A8B8CCFA2` and host bundle SHA-256 was `DD07685FF659D66CD7098287D0F7F07803FC7AC437E91270BBC164558239893E`. Windows reported build 26300. Tests used Electron 45.6.0, Chromium 156.0.8078.114, the primary display at scale 1, hidden native windows, disposable profiles and disposable forests. [Previous review](06-integrated.md) · [Current reviewer guide](../../sections/deep-work/reviewer/reporting.md)

## Verified workflows

- From `desktop`, `bun test` passed all 23 tests across six files. Coverage included evidence permissions, copied forests, cancellation and retry, source identity, atomic recovery and Markdown conflicts.
- `bun run smoke:release release/Drawbridge-vUjLzG/Drawbridge.exe` passed the packaged public-paper workflow. It read the original abstract, saved a note, asked from the source, branched from an answer, rasterised a cheatsheet, refined disjoint proposals, accepted and undid one, and started a separate Markdown tree. After copying the populated forest to another directory and opening it in a fresh profile, its source-chat link still opened the intended conversation. A second live process was refused access to the already-open forest. [Packaged workflow](../../../desktop/scripts/release-smoke.mjs)
- **QA-06-01 verified.** A fixture transport held the host-side model request open. Canceling the Markdown refinement aborted that transport. Inspection confirmed the host registers the request controller before reading the file, removes it on completion, checks for cancellation after the provider returns, and includes proposals in its confirmed-exit path. The renderer ignores superseded responses. No real key or paid request was used. [Host service](../../../desktop/src/host/forest-ipc.cjs)
- **QA-06-02 verified.** A separate native regression opened `# Local draft`, replaced the file externally with `# External changed`, and typed `x` in the editor. The recovery sibling contained `# Local draftx`. After switching to another forest and returning, the reviewer reopened the recovery sibling, typed `y`, closed the application and restarted. The recovered file contained `# Local draftxy` and the external file still contained `# External changed`. The packaged release regression independently verified preservation of both versions.
- The packaged reader exercised the two-column source, source and parent jumps, narrow split resize, zoom and bookmark restoration, mixed-scan region notes, editing and canceling linked deletion, and return to the selected published-paper abstract. The preceding review separately checked QA-05-01 on direct whole-file questions and standalone chats. [Reader harness](../../../desktop/scripts/research-loop-smoke.mjs)
- A separate larger-forest check added 120 Markdown files to a copy of `fixtures/portable-forest`. Mind map opened and exposed the final file in 1.74 seconds with 133 navigation controls. Zoom, fit, type filtering and node activation worked. Search opened an exact nested answer range; the library retained a renamed tree in its new folder. Individual file names were reachable in the keyboard list. [Discovery harness](../../../desktop/src/discovery/smoke.mjs)

## QA-07-01 · Medium · Some graph relationships disappear from keyboard navigation

In the real forest, rasterise a branch into `cheatsheets/test.md`, open **Mind map** and inspect **Mind map navigation**. The accessible list offered the generated file and source conversation as separate nodes. It exposed zero cheatsheet relationship actions, and node controls lacked a description connecting those two nodes. The frozen graph code skips list entries for edges without a passage anchor, including cheatsheet and whole-file links. The canvas still displays those edges. This affects DB-034, DB-050 and the real-forest counterpart of QA-01-05.

Expose each persisted relationship by source name, relationship type and target name. Make its destination or passage reachable by keyboard, and preserve unavailable-source indications. Verify the generated-file relationship in both directions, a whole-file conversation and a nested branch after moving the forest. [Graph panel](../../../desktop/src/discovery/panel.ts)

## QA-07-02 · Medium · Rapid source navigation can lose the unread indicator

Submit a standalone question, then immediately select a PDF from Explorer while the mock is answering. The supplemental reader regression timed out waiting for the completed question's unread tree marker. The shell contained the completed conversation. In the frozen draft-submit path, the UI waits for the host receipt and a refresh, then opens the new chat without rechecking whether the reader has moved to another panel. This exposes a race in focus and unread handling under DB-023.

Keep the reader's active panel when the acknowledged draft is already in the background. Verify the PDF remains active, the completed conversation is marked unread in Explorer and its tab, and opening the answer clears the marker. Retest with the draft moved or closed before the host receipt.

## Limits

The app launched from an isolated installed directory and profiles on the same Windows machine. No authorized DeepSeek key, second physical Windows machine, separate clean OS installation, physical elevated-DPI display, Narrator session or physical high-contrast configuration was available for independent verification. The model and web transports used fixtures for deterministic assertions. Quality, actual latency and cost of a live provider answer, live image understanding, and the cross-machine release acceptance remain open. The reader's supplemental ligature highlight test initially attempted selection while the text layer was becoming ready. The render-ready rerun then passed the ligature highlight and reached QA-07-02. The supplemental force-termination harness timed out waiting for the Playwright close event after killing its test process. Independent retry-after-force-close evidence is pending on the revised process-exit harness.

## Scores

| Area | Prior | Current | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 7.8 | 8.0 | Recoverable drafts, narrow reader and larger-forest navigation worked. Keyboard relationship discovery and physical accessibility coverage remain incomplete. |
| Functionality | 7.7 | 7.9 | The public-paper loop, scoped cancellation, conflict recovery, portable links and concurrent writer protection passed. Live provider and cross-machine outcomes remain unverified. |
| Code quality | 7.7 | 8.4 | Scoped controllers, revision checks, recoverable files and native tests close the two high-severity failures. Canvas and keyboard edge handling diverge. |
| Overall | 7.7 | **8.1** | Arithmetic mean of 8.0, 7.9 and 8.4. |

The review threshold is satisfied. The release checklist still has open acceptance conditions and QA-07-01 and QA-07-02. No out-of-scope feature requests were introduced.
