# Iteration 05 · Portable forest foundation

Independent reviewer `foundation_review` tested the Windows working tree over `07170c6` on 2 December 2026. The frozen review package was `desktop/release/Drawbridge-VcpAyX/Drawbridge.exe`. The packaged renderer SHA-256 was `958c4608e66d2468adc92d12d18d24dbf0766f25ef8630dccdc0081102dc1306` and the host services bundle SHA-256 was `a0e8e471de61f26068da73e3e91c7ae5ea11ad69e01cafb44e09f5857212e1c4`. Native runs used Windows x64, Electron 45.6.0, Chromium 156.0.8078.114 and primary display scale 1. [Previous review](04-appearance.md) · [Current reviewer guide](../../sections/deep-work/reviewer/reporting.md)

## Verified workflows

- From `desktop`, `bun run check` passed. `bun test` passed 13 tests across three suites. The real-store tests cover portable records, migration, damaged records, interrupted writes, containment, cancellation, retry and recursive branch context. Host inspection confirmed sender and session checks, a sandboxed renderer and profile-local per-folder layouts. [Store tests](../../../desktop/src/store/forest-store.test.ts) · [Job tests](../../../desktop/src/jobs/forest-jobs.test.ts)
- `bun run smoke` passed independently after allowing the native process launch. Two disposable copies of `fixtures/portable-forest` were opened through the toolbar using a scripted folder-dialog result. The question and answer persisted after switching away, returning and restarting. Dark mode persisted between folders and after restart. The other forest had no copy of the new chat. The smoke test also passed the earlier Markdown acceptance/undo regression, graph navigation, malformed layout recovery and restored groups under forced 1.5 DPR. [Native smoke suite](../../../desktop/scripts/smoke.mjs)
- A second harness launched the frozen executable with an empty temporary profile, opened a separate fixture copy, and resized the window to 800 × 600 CSS pixels. With the Markdown file and source-chat draft docked right, focus on **Resize active group** and ArrowRight changed widths from 312/312 to 280/344 pixels. Both widths matched after a process restart. Docking below produced heights of 266/266. ArrowDown changed them to 234/298, and both matched after another restart. Viewport and document widths were both 800. This closes QA-01-02 and supplies the outstanding cross-forest evidence for DB-014.
- The packaged executable launched directly and reopened the forest with the same profile. Native chooser browsing, an installer on a clean machine, physical elevated Windows scaling, high contrast and Narrator were unverified. A scripted dialog result exercises the complete host and renderer folder-open path following the operating system's choice.

## QA-05-01 · Medium · Source link disappears when a whole-file question is submitted

Open `readings/growth-strategy.md`, select **Ask about source**, and send a question. The draft provides a link to the document. The resulting conversation in the packaged build has zero visible source links. The neighboring document remains available in this layout, but readers lose their direct route back when reopening the conversation on its own. The host keeps the whole-file association in the tree root. The workbench resolves only a source-passage parent when populating the conversation toolbar. [Workbench](../../../desktop/src/workbench/real.ts) · [Conversation panel](../../../desktop/src/workbench/conversation.ts)

Use the resource root as the source for a direct whole-file conversation. Keep the immediate parent link on recursive branches. Verify that the link opens the exact Markdown resource after sending and after restart, and that a standalone conversation has no unrelated source link. This finding affects DB-010 and DB-023.

## Coverage and scores

| Area | Prior | Current | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 7.0 | 7.2 | Compact controls, persistent themes, and keyboard resizing now work across real forests. The direct source link is lost on submission. Narrow PDF passage selection and physical accessibility checks remain open. |
| Functionality | 5.0 | 5.8 | New evidence covers opening, switching, restarting, and persisting real conversations. The full PDF, note, nested navigation, Markdown writing, live provider, and release acceptance workflows still lack end-to-end evidence in this build. |
| Code quality | 7.0 | 7.5 | Bounded IPC, portable schemas, recovery tests, and trusted host jobs improve the foundation. The mismatch between passage parents and resource roots needs a regression check. |
| Overall | 6.3 | **6.8** | Arithmetic mean of 7.2, 5.8, and 7.5, rounded to one decimal. |

DB-011, DB-012 and DB-013 have foundation evidence. DB-010's source return path needs the fix above. The next review should verify QA-05-01 alongside QA-01-03 and the PDF and source-selection workflows. Live model and web authorization, second-machine portability, and the final packaged research workflow remain open. No out-of-scope product changes were requested.
