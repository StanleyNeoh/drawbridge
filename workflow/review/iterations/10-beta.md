# Iteration 10 independent beta review

On 2 December 2026 I exercised the frozen Windows package `desktop/release/Drawbridge-HGZ3ru/Drawbridge.exe` using Electron MCP (`@ohah/electron-mcp-server` 0.1.0-rc.6 over stdio). I tested a first launch with a fresh profile, then a separate profile pointed at a disposable forest containing a handwritten Markdown file and a copy of the example PDF. I used the offline test provider. The first-launch experience fails the beta acceptance criteria.

| Where and severity | Expected user action and observed result | Backlog |
| --- | --- | --- |
| First launch, high | I expected Explorer. The app opened **Markdown tasks** under **Workspace prototypes**, with a prewritten `expected-value.md` assignment, a split control, and **Add task**. I had to choose **Workbench** to enter the second interface. | QA-09-02, 07 |
| Workbench Markdown, high | I opened `reading-drift.md` from the sample tree to request an edit. It displayed a prepared reading pane and **Source chat**. There was no task action or editable passage. In a real forest I found the separate working editor with **Add task** in the toolbar. The product sends readers to different implementations of the same apparent workflow. | QA-09-01, 04, 07 |
| Workbench toolbar, medium | The side and bottom docking icons still occupy toolbar space. Removing them requires verifying both drag destinations and keyboard commands. | QA-09-03 |
| Sample conversation, high | I opened **Returning to a passage** expecting to continue the exchange. It displayed **Sample answer** and links to a prepared branch and cheatsheet. There was no message field. | QA-09-06, 07 |
| Example PDF, high | I opened **two-columns.pdf** from the sample workbench. Its page consisted of a canvas with no selectable text layer. I could neither mark a passage nor start a conversation from selected text. This blocks creating a new branch at the first step. Opening a prewritten child does not exercise creation. | QA-09-08, 09 |
| Real conversation, medium | A question and follow-up both worked. Each returned the same template, echoing its respective question as “Mock response to …”. The requested predefined set of test answers was unavailable in the reviewed package. | QA-09-05 |

## Working paths

I opened `observations.md` in the real forest, selected its heading using the keyboard, pressed Ctrl+Shift+Enter, and entered an edit request to replace “blue” with “green”. The editor proposed a changed passage and offered **Accept** and **Discard**. I accepted and independently read the saved file. It contained “The lake was green.” In the same forest I opened **New chat**, sent “First beta question”, then sent “Follow-up beta question”. Both user messages and both assistant replies were visible together in the same conversation. The composer remained available.

In the real forest, the PDF exposed page navigation, zoom, region selection, source questions, and text spans. Electron MCP reported a successful drag between two spans, but the browser selection was empty. I could not verify text highlighting or branching from this gesture. This is distinct from the confirmed absence of a text layer in the first-launch example.

## Review limits

The native folder chooser appeared. I could not confirm a selection through that OS dialog using the renderer MCP, so I selected the real forest by giving its disposable profile a recent-folder record before launch. Fresh-profile folder selection, restart persistence, restored highlights, both split gestures, and the saved child-to-parent jump still require acceptance verification on the replacement build. Earlier packaged smoke tests cover several of these paths on the production workbench. They do not address the first-launch findings above. This review used one Windows host and offline responses.

## Scores

| Area | Iteration 08 | This review | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 8.3 | 4.0 | The default assignment, prototype navigation, duplicate toolbar actions, and static reading and chat panes obscured the working research tools. |
| Functionality | 8.2 | 5.5 | Durable Markdown edits and follow-up messages worked in a real forest. The normal example entry blocked task creation, highlights, and branches. |
| Code quality | 8.5 | 7.0 | The real editor saves changes and the real chat maintains its thread. Separate sample and production panes expose materially different behavior under the same labels, and even the hidden sample editor remains mounted. |
| Overall | 8.3 | **5.5** | Arithmetic mean of 4.0, 5.5, and 7.0. |

The reviewed executable is the same one scored in iteration 08. The lower score reflects the newly exercised default experience and beta-user rubric. The highest-priority fix is to route first launch, example files, and user forests through the same functional workbench. Then repeat the passage-to-branch and edit-to-restart journeys on a fresh package. [Prior review](08-release-candidate.md) · [Acceptance criteria](../../CONTEXT.md#product-goal) · [Review follow-ups](../../work/todos/5-wave.md#review-follow-ups)
