# Drawbridge research workspace

## Product vision

Build an AI research workspace where reading, questioning, and writing can feed into one another. Read a source, take notes in your own words, and branch into a conversation when a question comes up. Turn a useful conversation into a Markdown cheatsheet you can read, question, and revise in the same forest. Return later to see what prompted a question and how the investigation unfolded.

## Forests, trees, and tree nodes

- A **forest** is a folder on disk. It can hold the files and research data for many **trees**.
- A **tree** is an investigation rooted at an eligible file in the forest. A PDF, a Markdown file, or a file created when starting a new chat can be the root.
- A **tree node** is an eligible file inside the forest folder or its subfolders. Every eligible file can act as a node, including files already in the folder and files created in Drawbridge. PDF, chat, and Markdown files provide selectable and highlightable content.
- For an investigation that starts from a file, create the tree when the reader explicitly submits a question from that file. The file becomes the root and the question keeps its passage anchor. Readers can open a file and select its content before starting a tree.
- Another question asked directly from that same root file starts a separate chat in the existing tree. A regular follow-up in an open chat continues that conversation. Asking about a selection in a chat starts a child chat linked to the selected passage.
- A question about selected PDF, Markdown, or chat content opens a passage-linked chat panel for a back-and-forth conversation. Asking from within chat content works recursively. Opening a chat from another node keeps its link to that node and selection.
- A chat can be **rasterised** into a summarised Markdown cheatsheet. Save it as a regular `.md` file in the same forest and put a link to the source chat inside the file. The link opens that chat in Drawbridge after reopening or moving the forest. The file is eligible to act as a tree node like any other Markdown file and is not automatically attached beneath its source chat.
- In chat, an explicit `/rasterise` command invokes a tool to create the Markdown file. The command can specify what the document should cover and its filename, for example `/rasterise Make derivation of kelly criterion as kelly.md`. Use the request to focus the cheatsheet on the requested material.
- `/rasterise` uses the same conversation context as chat. It uses the current conversation and the path to the root through each branch point. It cannot reference child or sibling chats in the first version.

## MVP approach

- Target Windows desktop for the first MVP. The VS Code extension is the initial prototype. Evaluate the production host using the Markdown task workflow, movable panels, and the forest mind map. [Desktop implementation research](../research/consultant/desktop-implementation/README.md)
- Build the initial MVP in small increments and test the complete research workflow early.
- Readers choose the answer model in Drawbridge settings from the models supported by the first version's inference setup.
- Support user-provided DeepSeek API tokens in Drawbridge settings so readers can use DeepSeek models. Store the token outside the portable forest folder.
- Exercise the full workflow with a real paper. Open it in a forest, add a note, ask from a selection, keep reading while the answer runs, and branch from a claim in the answer. Rasterise a chat into Markdown, ask a question from the cheatsheet, then use **Add task** from a selection. Request an edit elsewhere in the file, refine the suggestions in the task chat, and accept an individual edit. Reopen the forest and verify that notes, conversations, and passage links still work. Include a scanned page in the acceptance run.

## Reading and asking questions

- Use standard text selection on PDF text, chat content, and Markdown. Preserve the selected range in the composer and when restoring its highlight.
- For a selection in any tree node, show **Ask about selection**. It opens a chat panel with the excerpt and supports ordinary follow-up messages. Beside it, show **Add note** for PDF and chat selections and **Add task** for Markdown selections. A note records the reader's own words and can be reopened from its anchor.
- Render selectable and scanned PDF pages. When a page or region has no usable text layer, support OCR, screenshot selection, or both. Keep the page and region available as a source anchor when the selection is an image.
- Bookmark a PDF page to pick up where you left off. Use the page index to jump directly to a page.
- For a text question, start with the selection and its surrounding paragraph, then expand to the section and broader parts of the source as needed. The AI decides how far to look within the authorized scope by default.
- Readers can specify the scope or context for a question. The AI can also use the web when answering.
- The AI asks before searching the web by default. Readers can enable automatic web search in forest or tree settings. A tree inherits the forest setting unless it has an explicit override.
- The composer offers a **Search the web** control that requests web search for the next question. In ask mode, the reader still reviews and approves the exact query. In automatic mode, the search can run under the effective setting.
- The web-search approval prompt shows the exact query and lets the reader edit it before it is sent.
- The AI must get the reader's opt-in before searching other resources in the forest.
- When forest-wide AI search is enabled, its default scope includes every PDF in the forest folder and its subfolders. Readers can narrow that scope. Which Markdown files are eligible for forest-wide search remains an open question.
- Settings show the AI search scope as a file tree with checkboxes. Readers can exclude individual eligible files or entire subfolders.
- The opt-in prompt lets readers decline, allow the search for the current question only, or allow it for the current question and carry that permission forward.
- Carried-forward permission applies to the current tree, including its branches.
- The first version cites PDF and web sources alongside the claims they support. A PDF citation jumps to the relevant passage in the reader. A web citation opens the original source.
- Answer metadata shows which PDF pages, text lines, or image regions the AI accessed. It also lists scanned pages in scope that were skipped because no usable text or image evidence was available.
- The answer arrives asynchronously in an anchored chat, so the reader can keep reading while it is generated.
- Reopen a conversation from the original passage or jump from the chat back to that passage. Continue it with follow-up messages as in a regular AI chat.

## Reviewing chat content

- Select a sentence, paragraph, or other passage in a chat. Save the branch marker when a question about that selection is submitted. Saving a note keeps its link to the passage and leaves the conversation unchanged.
- Readers can also use **Add note** from an answer's message menu to attach a note to the whole answer without selecting text. Readers can reopen it from that answer as the conversation grows.
- Notes have an optional title. Readers can edit the title and body while keeping the note anchored to its original passage or answer.
- Asking about selected chat text starts its own chat branch, anchored to that selection. A regular follow-up continues the current chat.
- The **Ask about selection** composer offers **Explain this** for PDF and answer passages. Choosing it immediately submits a standard explanation question and follows the same conversation, anchoring, and permission rules as a typed question.
- A new branch inherits the highlighted text and the parent conversation through the message that contains the highlight.
- In the first version, questions in a branch use its own messages and the ancestor path to the root. Each ancestor contributes only through the message where the next branch begins. Later ancestor messages, sibling branches, and child branches stay outside the conversation context.
- The first version provides no cross-branch references that add another branch's messages to a question's context.
- Review chat content inside branches the same way. A branch can have its own branches.
- Navigate between the main conversation and its branches, and return to the exact passage that prompted a branch.
- Show an expandable path in the chat from the main thread to the current branch. The expanded path shows the excerpt that prompted each branch and lets readers jump to that excerpt in its parent node.
- The first version supports two ways to open a branch. Select the marker beside the passage that started it, or find it in a collapsible conversation tree that shows the main thread and nested branches. The tree is the first-version exploration history.
- From the conversation root, bookmark and label branches so they are easy to revisit.

## Markdown writing

- Open an existing Markdown file or a rasterised cheatsheet from the forest as a tree node. Select a passage to show **Ask about selection** and **Add task**.
- Offer AI-powered inline suggestions while editing Markdown.
- **Add task** opens a collapsible chat overlay in the right margin of the Markdown editor. The selection gives the task its starting context. The reader can ask for changes anywhere in the same file, such as adding a section elsewhere or continuing a mathematical derivation.
- While **Add task** generates or refines suggestions, the target Markdown file is read-only in Drawbridge. Restore editing when suggestions appear or the request fails or is canceled.
- Proposed changes appear as inline diffs in the Markdown editor. The reader can continue prompting in the same overlay to refine the suggestions or accept individual edits. Only accepted suggestions update the file.

## Workspace layout

- Let readers choose **Light** or **Dark** in application settings. Apply the choice immediately to open panels and remember it in the local desktop profile across forests and restarts.
- Use VS Code as the primary design reference for compact tabs, Explorer rows, panel headers, and contextual toolbars. Give the paper, editor, and conversation most of the window. Keep reading text and keyboard focus indicators legible at narrow widths.
- Use one icon button for familiar actions such as closing a tab, splitting an editor, or collapsing a pane. Give each icon a tooltip and an accessible name. Keep visible labels for research actions whose meaning needs words, such as **Ask about selection** and **Add task**.
- Use a VS Code-style workspace layout with a file Explorer, editor tabs for PDFs and Markdown, and passage-linked chats alongside the files. Use collapsible trees for search results and chat branches, and carry the forest-to-tree settings hierarchy into the interface.
- Open passage-linked chats in a side panel by default so the document and conversation can stay visible together.
- Make chat tabs draggable so readers can place the panel where it works for them, as in VS Code or Obsidian.
- When an asynchronous answer is ready, show a brief in-app notification. Mark the answer as unread on the passage marker, the conversation tree entry, and the chat tab when open. Clear the unread indicators when the reader opens the answer.
- The desired close behavior is to warn readers about running tasks before the window closes and terminate any remaining tasks on close. Validate the chosen host's close handling and interruption recovery.
- When a reader reopens an interrupted chat, keep the original question at its anchor, mark the answer **Interrupted**, and offer **Retry** in place.

## Forest library

- Readers open a folder as a forest. Files that serve as nodes, including saved chat files, reside inside that folder.
- `.meta/` holds notes, highlights and their anchors, screenshots, and other forest metadata.
- `.chats/` holds one file per conversation, including each branch. A UUID identifies each chat file. Each file stores the ordered prompts and answers for its own conversation and, when it has a parent, a link to the originating location.
- For a chat started from a PDF or Markdown file, the parent link identifies the source file and passage or image region. For a chat started from selected text in another conversation, the parent link identifies the parent chat by UUID and the selected passage within it. A standalone root chat begins without a parent.
- Forest folders are portable in the first version. Copy or move the entire folder to another Windows computer and reopen it with its PDFs, Markdown files, trees, annotations, and passage links intact.
- Show the forest folder and its subfolders in the file Explorer. Readers can open a PDF or Markdown file directly from the file tree.
- Each forest has an Obsidian-style **Mind map** that shows how file nodes and chat nodes link. Show chats linked to a source passage, child chats linked to their parent conversation, and Markdown cheatsheets linked to their source chat. Selecting a node opens the file or chat. Use saved links to build the map so it reflects the forest on disk.
- Each forest has a settings page where readers can manage search permissions and related preferences. Provide sensible defaults.
- Readers can explicitly grant permission to search other eligible forest resources across all trees in the forest.
- Each tree has its own settings page and inherits its forest's settings by default. For each field, show the effective value and whether it is inherited or overridden. An explicit tree override takes precedence over the forest setting. Clearing the override restores inheritance.
- Readers can inspect and change a tree's carried-forward search permission in that tree's settings.
- Excerpts referenced by chats stay highlighted in the originating node. Readers can select a highlight to reopen the associated chat.
- Removing or replacing a PDF preserves its linked chats and original excerpts. If the original PDF is unavailable, mark its passage links as unavailable.
- Passage links stay intact when a PDF is renamed or moved within its forest folder and the app can identify it as the same PDF. A different PDF at the original location does not inherit those links.
- When multiple chats reference the same excerpt, show one marker with a count. Selecting it lists the questions that started those chats. For overlapping excerpts, show distinct markers and emphasize the corresponding excerpt when a marker is selected.
- Readers can remove standalone highlights. For a linked highlight, **Remove highlight** offers to delete the attached research and shows which notes, chats, and branches would be removed, including affected descendant branches. Deletion requires explicit confirmation. Canceling preserves the highlight and its links.
- The AI generates a default title for each tree. Readers can rename it.
- Readers can search trees within the current resource or across the forest.
- Search matches tree titles, opening questions, source excerpts, and messages throughout the tree. Readers can filter the results. A branch message match shows the tree title and a snippet and opens the matching message.
- Group search matches under collapsible trees, similar to the VS Code Search tree view. Expanding a tree reveals its matching snippets, each of which opens the matching location.
- The first version of forest search has a **Resource** filter for selecting a specific source and a **Match type** filter for titles, opening questions, source excerpts, or messages.
- Forest search marks results for trees with unavailable source PDFs and offers a dedicated filter for those results.
- Organize saved trees into folders and reopen them later.

## Open questions

Discuss one question at a time. For each proposal, assess what works and add concrete risks we can address as open questions.

- How should a rasterised cheatsheet distinguish source-backed facts from unverified claims in the conversation?
- How should Markdown anchors recover when an edit moves, rewrites, or removes the original passage? Consider automatic reattachment only when the match is unambiguous and showing the original excerpt when a passage is unavailable.
- How should **Add task** handle a pending inline diff if an overlapping manual edit occurs after editing is restored?
- What should the scanned-PDF fallback prioritize? OCR supports text selection and search. A screenshot can preserve a formula, figure, or region that OCR cannot represent reliably. Test how each restores its anchor and what data is sent to the configured model.
- Which Markdown files should forest-wide AI search include after opt-in, especially generated notes and cheatsheets that may repeat unverified claims?

## Thinket review decisions

- Feature 1, AI highlight. Use ordinary text selection and an explicit **Ask about selection** action in PDFs and AI answers. Opening the composer preserves the excerpt. Submitting from an answer creates an anchored branch. Readers can also take notes on selected PDF and answer passages. [Thinket feature list](https://thinket.ai/en/features)
- Feature 2, Explain this. Include an immediate-send explanation shortcut in **Ask about selection** for a PDF or answer passage. It starts an anchored chat from a PDF selection or an anchored branch from an answer selection. [Thinket feature list](https://thinket.ai/en/features)
- Feature 3, Translate. Defer a dedicated passage-translation action beyond the initial scope. [Thinket feature list](https://thinket.ai/en/features)
- Feature 4, Highlight unit. Use standard text selection in the first version. [Thinket feature list](https://thinket.ai/en/features)
- Feature 5, Remove a highlight. Offer to delete linked research from **Remove highlight**. Show what would be affected and require explicit confirmation. [Thinket feature list](https://thinket.ai/en/features)
- Feature 6, Memo highlight. Place **Add note** beside **Ask about selection** for selected text in PDFs and AI answers. Save the note at its passage and let readers reopen it there. [Thinket feature list](https://thinket.ai/en/features)
- Feature 7, Memo circles. Support notes on whole AI answers through the answer's message menu, as well as notes anchored to selected passages. [Thinket feature list](https://thinket.ai/en/features)
- Feature 8, Memo title and editing. Give notes optional titles. Let readers edit the title and body while preserving the original anchor. [Thinket feature list](https://thinket.ai/en/features)
- Feature 9, Context. Show an expandable path in the chat from the main thread to the current branch, with the initiating excerpts and links back to them. [Thinket feature list](https://thinket.ai/en/features)
- Feature 10, This branch only. Default to branch-only conversation context. Use the inherited conversation and the branch's own messages. [Thinket walkthrough](https://thinket.ai/en/learnmore)
- Feature 11, Reference. Defer explicit cross-branch context. The future copyable branch link remains a navigation feature. [Thinket walkthrough](https://thinket.ai/en/learnmore)
- Feature 12, Web search. Add a per-question **Search the web** control. Use the effective web-search setting and preserve exact-query approval in ask mode. [Thinket walkthrough](https://thinket.ai/en/learnmore)
- Feature 13, Files and photos. Defer a composer picker for adding a specific forest PDF to one question. The scanned-page screenshot fallback is tied to a PDF node in the forest. External file and photo attachments are outside initial scope. [Thinket feature list](https://thinket.ai/en/features)
- Feature 14, Answer model. Choose the answer model in Drawbridge settings. Questions use the configured model. [Thinket feature list](https://thinket.ai/en/features)
- Feature 15, Exploration history. Use the collapsible conversation tree for history and branch navigation. The forest Mind map shows links across files and conversations. [Thinket feature list](https://thinket.ai/en/features)
- Feature 16, My forests. Adopt forest, tree, and tree node terminology. Use the folder itself as the forest and allow every eligible file inside it to act as a tree node. [Thinket feature list](https://thinket.ai/en/features)

## Research needed

- Review the chosen desktop layout with readers once the first increment can be tried. Check side-by-side reading space, panel movement, keyboard navigation, and whether the forest mind map helps readers find related work. [VS Code prototype layout research](../research/consultant/vscode-layout/README.md)
- Evaluate cloud providers, local models, and support for both before deciding how AI runs in the first version. Compare answer quality for PDF questions, setup and hardware requirements, cost, and whether document excerpts leave the device. [AI model and deployment research](../research/consultant/ai-models/README.md)
- Validate the VS Code extension on Windows. Prototype a custom PDF editor tab, a side chat webview, and a native tree view for branches. Verify PDF text selection and passage restoration across zoom, split views, and reload. Check what control the extension has over chat panel placement and whether it can warn about pending answers before shutdown. Test persisting pending questions and offering **Interrupted** and **Retry** after reopening. [Custom Editor API](https://code.visualstudio.com/api/extension-guides/custom-editors) · [Workbench views](https://code.visualstudio.com/api/ux-guidelines/views) · [Shutdown warning request](https://github.com/microsoft/vscode/issues/314431) · [Windows extension research and prototype](../research/consultant/windows-extension/README.md)
- Prototype a cheatsheet round trip from linked chat to an editable Markdown node. Test the right-margin task overlay, the Markdown file's read-only state during generation and refinement, and acceptance of individual diffs. Verify that editing is restored after success, failure, or cancellation and that passage links work after moving sections, accepting an edit, and copying the forest to a different path.
- Compare OCR and region screenshots on scanned prose, formulas, and figures. Verify that notes and chats return to the same page region after zoom and reload.

## Future versions

- Consider a composer picker for adding a specific forest PDF as context for one question.
- Copy a reference to a whole branch or a highlighted excerpt from a right-click menu. Paste it into a main-thread follow-up to link back to the branch or excerpt.
