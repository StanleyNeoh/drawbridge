# Iteration 11 independent workbench beta review

Two independent reviewers exercised the frozen Windows x64 package `desktop/release/Drawbridge-VL6kfl/Drawbridge.exe` on 2 December 2026. The Markdown review used a 1244 × 821 renderer at 100% scale. We used Electron MCP 0.1.0-rc.6 over stdio, matched the renderer target IDs to our isolated launch profiles, and used newly authored files and local mock responses. Windows dialog automation covered the native picker. CDP mouse events supplied gestures unavailable in the MCP controls. The [baseline package](10-beta.md) scored 5.5 overall.

## Direct observations

- A clean profile opened with **Open forest**, **Appearance settings**, and **Open example paper**. Explorer and the editor appeared on opening a forest. The old prototype switcher, separate Markdown tasks tab and two dock-direction buttons were absent.
- One reviewer initially opened a folder through the disposable profile's recent-folder record. We separately clicked **Open forest** through MCP, entered a second folder in the application's actual Windows picker and activated its confirmation button. The title changed to **Second field notebook** and the editor displayed the newly authored `Native folder.md`. The application read the chosen directory and its contents.
- In `Specimen.md`, the reviewer selected “Small apples fall early.” and right-clicked at (258, 185). **Add task** appeared at (262, 189). MCP activated it, submitted a request to replace “Small apples” with “Ripe apples” and accepted **Passage 1**. An independent disk read found “Ripe apples fall early.” and the surrounding sections intact. The same text appeared in the editor after terminating and relaunching the app.
- **New chat** accepted “Describe my field notes.” The next prompt went into the visible **Question** field with the “Ask a follow-up…” hint. The two requests produced different catalog replies, one about identifying a claim and one about comparing observations. The relaunched app restored both questions and both replies together. The reviewer changed Light to Dark from the settings control and observed the persisted dark theme on restart.
- **Open example paper** rendered a selectable two-column PDF. A real pointer drag selected part of the right-hand column, **Highlight** added an accessible marker, and a question about that selection produced a reply. Selecting part of the reply revealed **Branch from passage**. The reviewer sent “Which claim?”, received a distinct second answer and found **Branches (1)**. **Parent conversation** returned to the original answer with the selected passage highlighted.

- The PDF reviewer dragged a chat tab to the right edge and then to the bottom edge. At 1244 × 821, the right-hand group started at x733 and the child group below it started at y442. The PDF stayed in the left group at x223. Both Ctrl+Alt+Right and Ctrl+Alt+Down also created the intended split. After a normal window close and relaunch, the reviewer found all three panes, both highlights, both conversations with their composers, and the parent link. Playwright supplied the native tab gestures alongside Electron MCP inspection.

## Findings during retest

| ID and severity | Reproduction and user impact | Fix and verification |
| --- | --- | --- |
| QA-11-01 · Low | Open New chat, submit the first message and read the workbench status. It says “New chat closed” while the newly saved conversation and its composer are still active. After a follow-up the same stale announcement is visible to the accessibility tree. A reader expects the status to confirm that the conversation started. | Suppress the draft-close announcement during conversion and announce the saved conversation. Inspect the live status after the first answer and verify that an intentional tab close still announces closure. |
| QA-11-02 · Low | Open the optional example paper. Explorer lists `two-columns.pdf`, and the page footer describes it as a “Synthetic research fixture.” The selectable content works, but readers see a test artifact on their first visit. | Give the built-in example a reader-facing title, filename and content. Reopen from a clean profile and verify that selection, highlights and branches still work. |
| QA-11-03 · Medium | Open the workbench in light mode on `Drawbridge-9uDG2X`. The three icon-only discovery buttons at the right looked like overlapping dark squares. Hover labels distinguished them, but the symbols gave the reader little basis for picking a tool. | Render a recognizable magnifier, books and connected nodes. Inspect screenshots in both themes and open the corresponding controls. |

## Corrected packages

On `Drawbridge-9uDG2X`, a fresh profile opened **Returning to a source.pdf**, an original field guide using a garden notebook as its example. Its footer reads “Reading methods / Illustrative field notebook”. A pointer drag selected “Keep the source passage ” and **Highlight** created an accessible mark. The visible page finished loading and enabled source questions. A new chat about the garden note produced a reply, kept the follow-up composer open and announced **Conversation started**. Deliberately closing the tab announced the named conversation's closure. QA-11-01 and QA-11-02 passed.

On `Drawbridge-xqg6WR`, reopening the same forest restored the new paper and its saved highlight. The reviewer inspected actual Electron MCP screenshots in Light and Dark. The magnifier, books and connected nodes were distinguishable in both. Clicking each in turn opened **Search**, **Library** and **Mind map**. QA-11-03 passed.

## Corroboration and limits

From `desktop`, the Markdown reviewer ran `bun run check` and `bun test`. Type checking and all 24 tests in six files passed. Tests cover authorization and validated claims, forest isolation, graph edges, interrupted jobs, ambiguous anchors and stale writes. The new workbench opens files through the existing host/store boundary and reuses the production document and conversation components. The duplicate initial UI drove the code-quality deduction in the [baseline review](10-beta.md).

The lead separately reported successful packaged release and first-launch/chat tests. The release harness exercises the research loop, stale edits, retry after termination and copying the forest. Its dialog substitution supplements the independent native-picker interaction above. The lead also reported two authenticated Flash requests on this candidate, a scanned chart median of 21 in 2883 ms and a citation jump back to the public paper in 1333 ms. The independent reviewers used offline mode throughout. [Release smoke](../../../desktop/scripts/release-smoke.mjs) · [Historical provider results](INDEX.md#historical-provider-evidence)

This review used one Windows installation. A separate machine, clean Windows installation and physical accessibility matrix still require the corresponding environment. These checks receive no passing credit here.

## Scores

| Area | Iteration 10 | Corrected candidate | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 4.0 | 8.4 | Tested workbench entry, point-of-use task action, legible discovery icons in both themes, purposeful example and understandable conversation announcements. Physical accessibility and elevated scaling remain unverified. |
| Functionality | 5.5 | 8.6 | Native folder selection, on-disk edits, repeated questions, passage and answer selection, child creation, navigation, split gestures and restart passed. Second-installation and clean-OS acceptance remain open. |
| Code quality | 7.0 | 8.5 | First-launch and reopened files use the same persisted workbench, the catalog exercises distinct turns and the task flow reached the real storage layer. Type checks and storage/provider regressions passed. The three follow-ups needed native UI inspection beyond the test suite. |
| Overall | 5.5 | **8.5** | (8.4 + 8.6 + 8.5) / 3 = 8.5. |

All nine user-review items and the three follow-ups passed across the specified frozen packages. The final package recheck targeted the changed toolbar and restored the revised PDF's saved highlight. Full release sign-off still depends on the outstanding Windows environments. [Acceptance criteria](../../CONTEXT.md#product-goal) · [Backlog](../../work/ACTIVE.md)

On the final xqg6WR executable, the PDF reviewer also started a fresh profile and highlighted “the source passage” in *Returning to a source*. From a different selection, “your question”, the reviewer opened a source chat, selected “main claim” in its answer and created the child “What else should we measure?”. After a normal close and restart, **Parent conversation** selected the exact words “main claim” again. Clicking the restored PDF marker opened the page-one highlight entry with its original quote. This directly verifies QA-09-08 and QA-09-09 on the distributed guide.
