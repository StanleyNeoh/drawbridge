# Independent review of selection, chat context and navigation

3 December 2026, Windows x64, 100% display scale. I reviewed the packaged app independently of implementation. I started on Home in a fresh profile, used the bundled *Returning to a source* paper, then opened a separate forest containing my own `Daybook.md`. The reader window measured 826 × 640 CSS pixels. The [user review](15-user-selection-and-chat.md) and [acceptance checklist](../../work/iterations/15-user-review.md) define the scope.

I connected Electron MCP 0.1.0-rc.6 over stdio to the Windows executables. I used its accessibility snapshots and Home controls and supplied native drag, mouse and keyboard input through Playwright on the same loopback targets. The fresh-folder check supplied my test directory as the native dialog result. I exercised the chooser entry point and actual files. Manual Windows folder-picker operation, physical assistive technology and a second Windows installation remain unverified.

## Independent observations

| Workflow | Actions and results |
| --- | --- |
| PDF selection at narrow width | In `Drawbridge-Y8sUbp` I dragged over “source passage” in the example paper. The text rectangle stayed at x252.2, y349.9, and the reader toolbar remained 31 pixels tall. Selection alone showed no Add note button. A right-click at x395.6, y359.9 opened a 270-pixel-wide editor at x399, y363. Both actions fitted within the window. |
| Save a note or highlight | Right-clicking the saved PDF marker and entering “Check the wording again before comparing methods.” added that note under the paper in Explorer. For another passage, I selected “Keep”, pressed Shift+F10 and chose Add note with an empty field. Explorer showed “Highlight · Keep”. |
| Anchored Explain and prompt | Typing “Why keep these words together?” in the passage overlay and choosing Explain this created a conversation under the PDF. Its prompt and the turn’s Request body contained the question followed by “Selected passage” and “source passage”. The debug dialog identified its source as **Local mock input**. |
| Actual mock output and math | The first canned answer contained the heading “Reading the claim”, an ordered list and bold text. From “main claim” I asked “How would I check the main claim?”. Its answer contained three KaTeX expressions, one in display layout, and the KaTeX math font loaded. These were canned answers to my own short questions. |
| Nested context | I selected “positive difference means” across bold and plain text in the child answer and used Shift+F10 to explain it. The inspector showed exactly five messages in order, comprising the root question, root answer, child question, child answer and my new question with that exact visible excerpt. The first two questions retained their respective “source passage” and “main claim” excerpts. |
| Compact navigation and rename | Explorer’s context menu renamed the child to “Claim checks”. Its open tab updated. Home showed Open forest and the recent example forest, and resuming restored the renamed conversation. The workbench had no Library or Resize icon. The map exposed its close and view controls above the graph with no duplicate button list below it. |
| Own Markdown folder | From Home on `Drawbridge-CixzXk` I clicked Open forest, opened `Daybook.md` from Explorer and enabled Preview. A native drag across bold and plain text selected “north bed dried”. The paragraph’s y-coordinate stayed fixed through selection. The passage menu accepted a note and a question. This path revealed the three findings below. |

## Findings on Drawbridge-CixzXk

| ID and severity | Reproduction and impact | Acceptance |
| --- | --- | --- |
| QA-16-01 · Medium | In Markdown Preview, select “north bed dried” from `The **north bed** dried slowly after rainfall.` and ask “What did the north bed show?”. Request body showed `north bed** dried`. Raw Markdown punctuation reached the prompt even though the user selected rendered text. | Verify the submitted prompt contains the visible words and returning to the anchor still locates the original source. |
| QA-16-02 · Medium | Add “Inspect the shaded bed tomorrow.” to the same passage. Explorer showed the saved note, but after clicking away, the rendered passage showed no highlight or hover preview. Right-clicking it exposed no passage action. The Edit note dialog opened from Explorer offered Save note and Cancel, with no action to return to the marked words. | Show and refresh a saved marker across formatted text. Verify hover, saved-passage context actions and returning to the exact visible passage after reopening. |
| QA-16-03 · Low | With Preview active, the footer instructed me to right-click to add a task. The menu offered Add note and Explain this. Clicking Split editor changed the control to “Close second view” while zero editors were visible. Suggest also remained in the toolbar. | Present instructions and controls appropriate to Preview, and restore the editing controls when returning to the editor. |

## Supporting evidence and limits

The host and renderer supply PDF.js standard font data. The implementation team's packaged evidence test monitors the missing-font warning while preparing a PDF question. The native chat tests supplement my three-generation path with sibling exclusion, later ancestor turns, restored request records and hosted request-body comparison using a transport fixture. I used the offline provider throughout this review. Actual hosted request and citation results remain documented in the [historical provider evaluation](INDEX.md#historical-provider-evidence).

The app separates the rendered quote from source offsets for relocation, uses one passage editor across readers and stores the request snapshot against its attempt. The discrepancies in Markdown Preview show why testing the same quote in both a conversation and a real Markdown file matters. [Preview mapping](../../../desktop/src/markdown/preview.ts) · [Conversation](../../../desktop/src/workbench/conversation.ts) · [Host-side PDF retrieval](../../../desktop/src/evidence/research.ts)

DB-050, DB-052 and DB-053 still require physical accessibility and display testing, second-machine portability and a clean Windows installation. DB-054 depends on those release checks. This iteration adds no fresh live-provider or clean-OS measurements.

## Scores before the corrections

| Area | Iteration 14 | Drawbridge-CixzXk | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 8.7 | 7.6 | The narrow editor stayed stable and the contextual actions worked. The invisible saved passage and editing controls in Preview cost time and made a real note appear unsaved. |
| Functionality | 8.7 | 7.8 | The PDF-to-nested-chat path retained its history. The Preview request contained punctuation the reader did not select, and saved Preview passages could only be managed from elsewhere. |
| Code quality | 8.4 | 8.1 | The provider snapshot and chat range mapping supported precise checks. The Markdown integration did not consistently carry the visible quote or refresh its reader annotations. |
| Overall | 8.6 | **7.8** | Mean of 7.6, 7.8 and 8.1, rounded to one decimal place. |

The candidate needed QA-16-01 through QA-16-03 corrected and independently rechecked.

## Recheck on Drawbridge-LvwO62

I repeated the corrected workflow twice, each time with a fresh profile, a newly created forest and a process restart. I connected Electron MCP to the final executable before opening the folder and after reopening it.

| Finding | Corrected result |
| --- | --- |
| QA-16-01 | I selected “north bed dried” across the bold boundary in Preview. The request inspector contained my question followed by that exact visible quote. Clicking the conversation’s **Daybook.md** source link selected the same three words in the rendered paragraph. |
| QA-16-02 | Saving the note immediately registered a rendered highlight spanning “north bed dried”. Clicking away and hovering over the words displayed “Inspect the shaded bed tomorrow.” Right-clicking the saved words exposed **Delete passage**. In the Explorer note editor, **Go to passage** selected the three visible words. I quit the app, resumed the forest and repeated the note jump. The mark and exact selection both survived. |
| QA-16-03 | Preview showed “Right-click selected text to add a note or ask a question.” Split editor and Suggest were hidden. Toggling back to the editor restored both controls. |

All three independent findings passed. The corrected build scored **8.7/10 overall**, compared with 7.8 before the fixes and 8.6 in iteration 14.

| Area | Corrected score | Basis |
| --- | ---: | --- |
| UI/UX | 8.8 | A reader can annotate a stable narrow page, see formatted responses, follow a saved marker and return from a chat. Pointer and keyboard passage entry points worked. Physical assistive technology and display configurations remain outside the evidence on this installation. |
| Functionality | 8.8 | The real-file workflow retained notes and quote positions after restart. The nested chat included the exact path and selected text. Same-host review and provider fixture coverage leave the cross-machine and clean-OS release checks open. |
| Code quality | 8.5 | The corrections reuse stored source ranges, apply a separate visible quote to model input, and refresh Preview highlights as notes change. The same formatted fixture now exercises prompt generation, hover and source return. Three integration gaps required a correction cycle. |
| Overall | **8.7** | Arithmetic mean of 8.8, 8.8 and 8.5. |

The remaining release gates are recorded under DB-050, DB-052, DB-053 and DB-054. [Backlog](../../work/ACTIVE.md)
