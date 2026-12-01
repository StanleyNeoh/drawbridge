# Research AI harness

## Product vision

Build an AI research workspace that acts as a second brain. Read source material, ask questions as they arise, and return later to see what prompted each question and how the investigation unfolded.

The core interaction is selecting a passage to start a conversation. The same interaction works in a book and in an AI answer, so a long response can be reviewed one claim or paragraph at a time while the main conversation continues.

## MVP approach

- Target a VS Code extension running in desktop VS Code on Windows for the first MVP.
- Start with the built-in VS Code layout for the first increment. Use Explorer for the project folder, an editor tab for the PDF, and a chat view beside it. Revisit custom docking after a UI/UX review of the reading workflow.
- Build the initial MVP in small increments and test the complete research workflow early.
- Use a real paper with selectable text to judge MVP readiness. Open it in a project, highlight a passage, ask a question, and keep reading while the answer runs. Open the answer, select a claim, and ask a follow-up in a new branch. Close and reopen the project, find the conversation, and jump back to the source passage.

## Reading and asking questions

- The first version supports PDFs with selectable text. Additional formats may be added in future versions.
- PDFs that mix selectable text with scanned pages can be opened and read in full. Show a short notice on scanned pages explaining that text selection is unavailable there.
- The PDF reader supports reliable text selection, highlighting, and annotation of a line or section.
- Bookmark a page to pick up where you left off. Use the page index to jump directly to a page.
- Highlight a passage and ask a question. The AI starts with the selected text and its paragraph, then expands to the section and broader parts of the PDF as needed. The AI decides how far to look by default.
- Readers can specify the scope or context for a question. The AI can also use the web when answering.
- The AI asks before searching the web by default. Readers can enable automatic web search in project or chat-tree settings. A tree inherits the project setting unless it has an explicit override.
- The web-search approval prompt shows the exact query and lets the reader edit it before it is sent.
- The AI must get the reader's opt-in before searching other resources in the project.
- When project-wide AI search is enabled, its default scope includes every PDF in the project folder and its subfolders. Readers can narrow that scope.
- Settings show the AI search scope as a file tree with checkboxes. Readers can exclude individual PDFs or entire subfolders.
- The opt-in prompt lets readers decline, allow the search for the current question only, or allow it for the current question and carry that permission forward.
- Carried-forward permission applies to the current chat tree, including its branches.
- The first version cites PDF and web sources alongside the claims they support. A PDF citation jumps to the relevant passage in the reader. A web citation opens the original source.
- Each chat tree node has metadata showing which PDF pages and lines the AI accessed to answer.
- Node metadata also lists scanned pages that were in scope and skipped because they had no selectable text.
- The answer arrives asynchronously in an anchored chat, so the reader can keep reading while it is generated.
- Reopen a conversation from the original passage or jump from the chat back to that passage. Continue it with follow-up messages as in a regular AI chat.

## Reviewing AI answers

- Highlight a sentence, paragraph, or other passage in an AI response, much like adding a comment in Word or Google Docs.
- Each new question about selected text starts its own chat branch, anchored to that selection. A regular follow-up continues the current chat.
- A new branch inherits the highlighted text and the parent conversation up to and including the answer that contains the highlight.
- Review answers inside branches the same way. A branch can have its own branches.
- Navigate between the main conversation and its branches, and return to the exact passage that prompted a branch.
- The first version supports two ways to open a branch. Select the marker beside the passage that started it, or find it in a collapsible tree that shows the main thread and nested branches.
- From the conversation root, bookmark and label branches so they are easy to revisit.

## Workspace layout

- Use the existing VS Code workspace layout. Readers browse the project in Explorer, open PDFs in editor tabs, and open passage-linked chats alongside the document. Use collapsible trees for search results and chat branches, and carry the project-to-tree settings hierarchy into the interface.
- Open passage-linked chats in a side panel by default so the document and conversation can stay visible together.
- Make chat tabs draggable so readers can place the panel where it works for them, as in VS Code or Obsidian.
- When an asynchronous answer is ready, show a brief in-app notification. Mark the answer as unread on the passage marker, the conversation tree entry, and the chat tab when open. Clear the unread indicators when the reader opens the answer.
- The desired close behavior is to warn readers about running tasks before the window closes and terminate any remaining tasks on close. Research which parts of this behavior the VS Code extension can support.
- When a reader reopens an interrupted chat, keep the original question at its anchor, mark the answer **Interrupted**, and offer **Retry** in place.

## Research library

- A project is a collection of resources and chat trees. PDFs are the first supported resource format.
- Each project lives in a folder the reader selects. The app stores the project's chat data in that folder.
- Project folders are portable in the first version. Copy or move the entire folder to another Windows computer and reopen it with its PDFs, chat trees, annotations, and passage links intact.
- PDFs must reside inside the project folder to be used as project resources.
- Show the project folder and its subfolders in a file tree, similar to the VS Code Explorer. Readers can open a PDF directly from the tree.
- Each project has a settings page where readers can manage search permissions and related preferences. Provide sensible defaults.
- Readers can explicitly grant permission to search other project resources across all chat trees in the project.
- Each chat tree has its own settings page and inherits its project's settings by default. For each field, show the effective value and whether it is inherited or overridden. An explicit tree override takes precedence over the project setting. Clearing the override restores inheritance.
- Readers can inspect and change a tree's carried-forward search permission in that tree's settings.
- Start a chat tree from an empty chat or by asking a new question about a selected PDF passage. When started from a selection, the tree's root references that excerpt.
- Excerpts referenced by chat roots stay highlighted in the PDF. Readers can select a highlight to reopen the associated tree.
- Removing or replacing a PDF preserves its chat trees and their original excerpts. If the original PDF is unavailable, mark its passage links as unavailable.
- Passage links stay intact when a PDF is renamed or moved within its project folder and the app can identify it as the same PDF. A different PDF at the original location does not inherit those links.
- When multiple trees reference the same excerpt, show one marker with a count. Selecting it lists the questions that started those trees. For overlapping excerpts, show distinct markers and emphasize the corresponding excerpt when a marker is selected.
- Each tree has a main thread and any branches created by asking about selected text in its answers.
- The AI generates a default title for each chat tree. Readers can rename it.
- Readers can search for chat trees within the current resource or across the project.
- Search matches tree titles, opening questions, source excerpts, and messages throughout the tree. Readers can filter the results. A branch message match shows the tree title and a snippet and opens the matching message.
- Group search matches under collapsible chat trees, similar to the VS Code Search tree view. Expanding a tree reveals its matching snippets, each of which opens the matching location.
- The first version of project search has a **Resource** filter for selecting a specific PDF and a **Match type** filter for titles, opening questions, source excerpts, or messages.
- Project search marks results for chat trees whose root points to an unavailable source PDF and offers a dedicated filter for those results.
- Organize saved chat trees into folders and reopen them later.

## Open questions

Discuss one question at a time. For each proposal, assess what works and add concrete risks we can address as open questions.

## Research needed

- Ask a UI/UX agent to review the built-in VS Code layout once the first increment can be tried. Check whether the PDF and anchored chat have enough room side by side, how easily readers can show or move the chat, and whether custom docking would solve a problem the built-in layout leaves open. [VS Code layout research](../research/consultant/vscode-layout/README.md)
- Evaluate cloud providers, local models, and support for both before deciding how AI runs in the first version. Compare answer quality for PDF questions, setup and hardware requirements, cost, and whether document excerpts leave the device. [AI model and deployment research](../research/consultant/ai-models/README.md)
- Validate the VS Code extension on Windows. Prototype a custom PDF editor tab, a side chat webview, and a native tree view for branches. Verify PDF text selection and passage restoration across zoom, split views, and reload. Check what control the extension has over chat panel placement and whether it can warn about pending answers before shutdown. Test persisting pending questions and offering **Interrupted** and **Retry** after reopening. [Custom Editor API](https://code.visualstudio.com/api/extension-guides/custom-editors) · [Workbench views](https://code.visualstudio.com/api/ux-guidelines/views) · [Shutdown warning request](https://github.com/microsoft/vscode/issues/314431) · [Windows extension research and prototype](../research/consultant/windows-extension/README.md)

## Future versions

- High priority. Add OCR so readers can select text, annotate passages, and start anchored chats in scanned PDFs.
- Copy a reference to a whole branch or a highlighted excerpt from a right-click menu. Paste it into a main-thread follow-up to link back to the branch or excerpt.
