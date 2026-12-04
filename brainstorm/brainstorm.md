# Drawbridge research workspace

## Product vision

Drawbridge is a Windows desktop research workspace where reading, questioning, and writing feed into one another. Open a folder of papers, Markdown files, and images. Select a passage or region, then attach a note or start a conversation at that spot. Branch from an answer when a new question comes up. Turn a useful conversation into a Markdown cheatsheet you can read and revise in the same forest. When you reopen or move the forest, the notes, conversations, and source links travel with it.

This document describes the product direction. The [task draft](../workflow/work/new-tasks.md) records proposed implementation and migration work, and the [product requirements](../workflow/CONTEXT.md) record accepted behavior.

## Forests, trees, and nodes

- A **forest** is a portable folder on disk. It contains the source files and research data for many **trees**. Explorer folders and the forest root organize the nodes.
- A **tree** is an investigation rooted at a source node or a standalone conversation. The forest's top-level Explorer entries and its research tree roots serve separate purposes. For example, a paper inside `papers/` can be a research root.
- A **forest node** is one of four types: conversation, Markdown, PDF, or image. Eligible files already in the forest can become nodes, as can content created in Drawbridge. A user-managed image and a saved screenshot use the same image type.
- Each node type supports selecting content and attaching another forest node to it. The child stores its parent node ID and the anchor. Explorer nesting follows the parent relationship. Other references, such as citations or cheatsheet backlinks, can also appear in the Mind map.
- For an investigation that starts from a file, create the tree when the reader explicitly submits a question from that file. The file becomes the root and the question keeps its passage anchor. Readers can open a file and select its content before starting a tree.
- Another question asked directly from that same root file starts a separate chat in the existing tree. A regular follow-up in an open chat continues that conversation. Asking about a selection in a chat starts a child chat linked to the selected passage.
- A question about a selection in any node opens an anchored conversation. Asking from within chat content works recursively.
- A chat can be **rasterised** into a Markdown cheatsheet. Save it as a regular `.md` file in the same forest with a backlink to the conversation. The backlink opens the conversation after reopening or moving the forest. The cheatsheet can start its own tree.
- In chat, an explicit `/rasterise` command invokes a tool to create the Markdown file. The command can specify what the document should cover and its filename, for example `/rasterise Make derivation of kelly criterion as kelly.md`. Use the request to focus the cheatsheet on the requested material.
- `/rasterise` uses the same conversation context as chat. It uses the current conversation and the path to the root through each branch point. It cannot reference child or sibling chats in the first version.

## Desktop workflow and verification

- Exercise the workflow in the Windows desktop workbench with a real paper. Add a Markdown note, ask from a selection, keep reading while the answer runs, and branch from a claim in the answer.
- Include a scanned page and a user-managed image. Select a region, attach a note or conversation, and verify that both the saved image evidence and the return jump work.
- Rasterise a chat into Markdown, follow its backlink, and use **Add task** from a selection in the cheatsheet. Refine two suggested changes and accept one. Copy the forest and verify that the changes, notes, and passage links reopen from the new location.

## Selections, notes, and model context

- Use text selection in PDF, Markdown, and conversation views, and region selection for images and PDF figures or scans. Preserve the selection in the composer and restore it when the reader jumps back from a child node.
- Offer **Ask about selection** or **Explain this** to start an anchored conversation, and **Add note** to attach an editable Markdown note. The Markdown editor also offers **Add task** for proposed document edits. A note started from a node's Explorer menu can link to the node without a passage anchor.
- A selection becomes a saved marker when the reader attaches a child. **Add note** requires non-whitespace content. Blank or canceled notes create no saved highlight.
- Save PDF region bounds so Drawbridge can jump back to the source. Keep a managed image crop for visual evidence when needed. For a user image, store the selected region relative to the original image and retain its revision.
- Bookmark a PDF page to pick up where you left off. Use the page index to jump directly to a page.
- Each node type defines its tool calls, context scope, and prompts. The source node determines the applicable research settings for an anchored request.

| Node type | Starting context |
| --- | --- |
| PDF | The page containing the text selection, with the focus marked, or the selected image region. The model can request more pages within the allowed scope. |
| Markdown | The containing section or a bounded excerpt around the selection. The model can request more lines within the allowed scope. |
| Conversation | The selected message and the branch history through each ancestor branch point. |
| Image | The selected region. Whether the model can also request the full image remains open. |

- Readers can specify the scope or context for a question. The AI can also use the web when answering.
- When hosted web research is available and enabled, DeepSeek chooses when to search or read a page. Drawbridge shows queries, opened URLs, and citations from the provider's metadata.
- The AI must get the reader's opt-in before searching other resources in the forest.
- When forest-wide AI search is enabled, its default scope includes every PDF in the forest folder and its subfolders. Readers can narrow that scope. Which Markdown files are eligible for forest-wide search remains an open question.
- Settings show the AI search scope as a file tree with checkboxes. Readers can exclude individual eligible files or entire subfolders.
- The opt-in prompt lets readers decline, allow the search for the current question only, or allow it for the current question and carry that permission forward.
- Carried-forward permission applies to the current tree, including its branches.
- Local citations jump to the evidence used by the answer, such as a text passage, conversation message, or image region. Web citations open the original page.
- Answer metadata shows which PDF pages, text lines, or image regions the AI accessed. It also lists scanned pages in scope that were skipped because no usable text or image evidence was available.
- The answer arrives asynchronously in an anchored chat, so the reader can keep reading while it is generated.
- Reopen a conversation from the original passage or jump from the chat back to that passage. Continue it with follow-up messages as in a regular AI chat.

## Reviewing chat content

- Select a sentence, paragraph, or other passage in a chat. Save the branch marker when a question about that selection is submitted. Saving a note keeps its link to the passage and leaves the conversation unchanged.
- Readers can also use **Add note** from an answer's message menu to attach a note to the whole answer without selecting text. Readers can reopen it from that answer as the conversation grows.
- Notes have an optional title. Readers can edit the title and body while keeping the note anchored to its original passage or answer.
- Asking about selected chat text starts its own chat branch, anchored to that selection. A regular follow-up continues the current chat.
- **Explain this** submits the reader's entered text as the opening question and attaches the selection as context.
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

- Open user-managed PDF, Markdown, and image files in place. A Markdown note's body lives in a regular `.md` file under its parent's assigned `_<forestnode>_childrens` folder. For a file-backed parent, the folder sits beside the source and uses its full filename, such as `_paper.pdf_childrens`. A conversation's assigned child folder sits at the forest root.
- Explorer hides physical entries whose names start with `_`. It shows linked child nodes beneath their parents. A child note can open directly in the Markdown editor even though its containing folder is hidden.
- Stable IDs identify nodes and relationships. Forest-relative paths locate the files. When Drawbridge moves a file-backed parent to another directory, its child folder follows it and the app updates the affected file paths.
- Copy or move the entire forest to another Windows computer and reopen it with the files, trees, notes, conversations, and links intact.
- The **Mind map** shows anchored children and references such as cheatsheet backlinks. Selecting a node opens it. Selecting a passage link returns to the source location.
- Each forest has a settings page where readers can manage search permissions and related preferences. Provide sensible defaults.
- Readers can explicitly grant permission to search other eligible forest resources across all trees in the forest.
- Each tree has its own settings page and inherits its forest's settings by default. For each field, show the effective value and whether it is inherited or overridden. An explicit tree override takes precedence over the forest setting. Clearing the override restores inheritance.
- Readers can inspect and change a tree's carried-forward search permission in that tree's settings.
- Excerpts referenced by chats stay highlighted in the originating node. Readers can select a highlight to reopen the associated chat.
- If a source becomes unavailable, retain the attached notes, conversations, and saved excerpts and show that the return jump is unavailable. Resolve moves using the source's identity and surface ambiguity when multiple files match.
- When multiple chats reference the same excerpt, show one marker with a count. Selecting it lists the questions that started those chats. For overlapping excerpts, show distinct markers and emphasize the corresponding excerpt when a marker is selected.
- A saved marker reflects an attached child. Before deleting linked research, show the affected notes, conversations, and descendant branches and ask for confirmation.
- The AI generates a default title for each tree. Readers can rename it.
- Readers can search trees within the current resource or across the forest.
- Search matches tree titles, opening questions, source excerpts, and messages throughout the tree. Readers can filter the results. A branch message match shows the tree title and a snippet and opens the matching message.
- Group search matches under collapsible trees, similar to the VS Code Search tree view. Expanding a tree reveals its matching snippets, each of which opens the matching location.
- The first version of forest search has a **Resource** filter for selecting a specific source and a **Match type** filter for titles, opening questions, source excerpts, or messages.
- Forest search marks results for trees with unavailable source PDFs and offers a dedicated filter for those results.
- Organize saved trees into folders and reopen them later.

### Portable storage

| Path | Role |
| --- | --- |
| `.meta/forest.json` | Forest identity, storage version, settings, resource references, and research tree roots. The proposed root `children` list reflects top-level Explorer entries. |
| `.meta/chat/<id>.json` | Conversation data, tree membership, and the chat's own parent link and anchor. |
| `.meta/markdown/<id>.json`, `.meta/pdf/<id>.json`, `.meta/images/<id>.json` | Per-file metadata, including path, revision, and any parent link or anchor. Image metadata covers user files and managed crops. |
| `.meta/markdown/index.json`, `.meta/pdf/index.json`, `.meta/images/index.json` | Rebuildable lookups from the complete forest-relative file path to the entity ID and metadata path. |
| `.meta/links.json` | Rebuildable lookup from parent ID to its direct children, with titles, filenames, and anchor summaries. The child record supplies the anchor for a return jump. |
| `.meta/chat/index.json` | Proposed location for the rebuildable conversation summary index currently named `.meta/chat-index.json`. |
| `.meta/image-store/<id>.png` | Drawbridge-managed image bytes for saved PDF region crops. |

The storage migration preserves existing chat and note IDs, turns, source anchors, and referenced screenshots. It writes and checks the new records before rebuilding indexes and committing the storage version. Legacy standalone highlights remain recoverable in the migration backup.

## DeepSeek support

- Work toward the full documented DeepSeek API suite. Map each endpoint and capability to a Drawbridge workflow and rollout milestone. Readers choose their model in Drawbridge settings and keep their API credentials in the desktop profile. [API coverage research](deepseek-files-table-research.md)
- Add **Model files** to **Views** as a dockable panel. Readers can upload files, list and search their account's files, inspect metadata, and delete files. Selecting a row's detail button opens a separate dockable panel beside the table. Uploaded files belong to the DeepSeek account, while forest nodes identify research content in the local forest.
- Use the same TanStack React Table component for **Model files** and **Model calls**. Both views offer search, filters, sorting, pagination, and a row action for details. Define the optional controls each view needs. Preserve conversation Debug access and raw and structured request and response inspection.

## Open questions

Discuss one question at a time. For each proposal, assess what works and add concrete risks we can address as open questions.

- How should a rasterised cheatsheet distinguish source-backed facts from unverified claims in the conversation?
- How should Markdown anchors recover when an edit moves, rewrites, or removes the original passage? Consider automatic reattachment only when the match is unambiguous and showing the original excerpt when a passage is unavailable.
- How should **Add task** handle a pending inline diff if an overlapping manual edit occurs after editing is restored?
- What should the scanned-PDF fallback prioritize? OCR supports text selection and search. A screenshot can preserve a formula, figure, or region that OCR cannot represent reliably. Test how each restores its anchor and what data is sent to the configured model.
- Which Markdown files should forest-wide AI search include after opt-in, especially generated notes and cheatsheets that may repeat unverified claims?
- Can an existing node be attached to a selection, or does that action create a new child? Which image formats and image-specific tools should launch first, and when can a model request the full image?
- Should the first DeepSeek Files milestone include attaching an uploaded file to a conversation? How should the conversation indicate an expired file or a different configured account?

## Earlier Thinket review decisions

These notes record the original design study. The sections above describe the current vision for selection actions, web research, and file support.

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

- Review the chosen desktop layout with readers once the first increment can be tried. Check side-by-side reading space, panel movement, keyboard navigation, and whether the forest mind map helps readers find related work.
- Evaluate whether local models would complement DeepSeek. Compare answer quality for PDF and image questions, setup and hardware requirements, and what content leaves the device.
- Verify selection and passage restoration across zoom, split views, and reload in the Windows desktop workbench. Exercise panel movement, shutdown with a pending question, and **Interrupted** and **Retry** after reopening.
- Prototype a cheatsheet round trip from linked chat to an editable Markdown node. Test the right-margin task overlay, the Markdown file's read-only state during generation and refinement, and acceptance of individual diffs. Verify that editing is restored after success, failure, or cancellation and that passage links work after moving sections, accepting an edit, and copying the forest to a different path.
- Compare OCR and region screenshots on scanned prose, formulas, and figures. Verify that notes and chats return to the same page region after zoom and reload.

## Future versions

- Consider a composer picker for adding a local forest node as context for one question.
- Copy a reference to a whole branch or a highlighted excerpt from a right-click menu. Paste it into a main-thread follow-up to link back to the branch or excerpt.
