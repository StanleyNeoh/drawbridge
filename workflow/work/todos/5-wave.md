# Wave 5 · Validate and package the release

- [x] **DB-051 · Durability and fault recovery.** Depends on `DB-024`, `DB-027`, and `DB-031`. Test force quit, simultaneous windows, external file changes, partial writes, rename and replacement, stale suggestions and replies, interrupted requests, and retries. Verify accepted edits, saved notes, and links remain usable.

## Review follow-ups

- [x] **QA-06-01 · High · Cancel the host Markdown request.** Propagate cancellation to the provider, including during exit, and suppress late results. [Finding](../../review/iterations/06-integrated.md)
- [x] **QA-06-02 · High · Preserve conflicting Markdown drafts.** Keep the external revision and local edits recoverable through closing, switching and restart. [Finding](../../review/iterations/06-integrated.md)
- [x] **QA-07-01 · Medium · Accessible graph relationships.** Name both endpoints for anchored and whole-file links and verify keyboard activation on a larger real graph. [Finding](../../review/iterations/07-release.md)
- [x] **QA-07-02 · Medium · Background answer focus.** Switch away before the question receipt, preserve the active document, and keep the answer unread until opened. [Finding](../../review/iterations/07-release.md)

### User review · 2 December 2026

The user reported these issues after the release-candidate review. The checks below describe what to verify in the workbench. [Original feedback](../../review/iterations/09-user-workbench-review.md)

- [x] **QA-09-01 · Markdown task context menu.** Move **Add task** from the top-right toolbar into a context menu at the mouse pointer. Verify that right-clicking selected Markdown preserves the selection and that the action remains accessible by keyboard.
- [x] **QA-09-02 · Workbench as the main application.** Open directly into the workbench and remove the separate **Markdown tasks** tab. Verify that a first-time user can open a folder and reach its Markdown files from Explorer.
- [x] **QA-09-03 · Dock controls.** Remove the side-dock and bottom-dock toolbar icons. Verify that dragging a tab can still create either split and that keyboard users can reach equivalent commands.
- [x] **QA-09-04 · Task creation in a real Markdown file.** Reproduce the reported failure from a Markdown tree node opened in Explorer. Verify that **Add task** opens the task conversation for the selected passage and accepts an edit request.
- [x] **QA-09-05 · DeepSeek response fixtures.** Provide a list of predefined response texts for testing. Verify that a question and a follow-up display the expected mock replies through the normal conversation UI without a key.
- [x] **QA-09-06 · Continue an existing conversation.** Ensure a visible, keyboard-focusable message field is available after an answer and when reopening the conversation. Verify that sending a follow-up appends it and its reply to that same conversation.
- [x] **QA-09-07 · Verify real workbench functionality.** Start with a new folder and a reader-created Markdown file. Open it, start a task from a selection, apply an edit, and continue a chat using the mock replies. Restart and verify the edited file on disk and the saved conversation. Record and fix any step that depends on hardcoded sample content.

- [x] **QA-09-08 · Highlight the example PDF.** Reproduce the issue in the same example PDF exposed by the application. Verify that dragging across selectable text selects the intended words, that the highlight action creates a visible marker, and that reopening the PDF restores it.
- [x] **QA-09-09 · Create a new branch.** Starting from the example PDF, ask about a passage, select text in the answer, and create a child conversation. Verify that the child accepts its first question, appears under the parent, and returns to the selected answer passage after reopening. Record the first step where branch creation fails.

### Iteration 12 user review

The user reported these issues on 2 December 2026. [Original review](../../review/iterations/12-user-workbench-review.md)

- [x] **QA-12-01 · Conversation hierarchy in Explorer.** Expand a source tree node to see its conversations, including those started with **Ask about source**. Show a left-hand `source` tag for whole-source chats and `anchored` for passage chats. Each attached conversation should appear once under its root. Show standalone conversations alongside the other roots and remove the separate Conversations dropdown.
- [x] **QA-12-02 · Delete from the passage or Explorer.** Replace the **Notes and highlights** toolbar icon with right-click deletion on a saved selection or its Explorer item. Verify both entry points for highlights, notes and attached conversations, plus deletion of a standalone chat in Explorer. Check the deletion preview, cancellation and saved result after reopening.
- [x] **QA-12-03 · Enter sends a chat message.** Verify that Enter submits exactly once in a new chat and in the follow-up field of an existing chat.
- [x] **QA-12-04 · Formatted assistant replies.** Render Markdown, rich text and LaTeX in assistant messages. Verify headings, emphasis, lists, code and both inline and display math in a saved reply. Check that selecting rendered text still supports branching.
- [x] **QA-12-05 · Research scope layout.** Group and label the available source and permission options so readers can identify what will be included and change it beside an open paper. Verify legibility in a narrow chat pane.
- [x] **QA-12-06 · Chat details layout.** Place **Bookmark conversation** with the editable details and give **Save** and **Cancel** a distinct action row. Verify spacing, keyboard order, and the result of saving or canceling.
- [x] **QA-12-07 · Hover preview for saved passages.** Hover over a highlighted or anchored region to preview its associated note or conversation. Verify that the preview shows the matching content and disappears when the pointer leaves.
- [x] **QA-12-08 · Click away to clear selection.** Click outside an active passage and verify that its selection styling and selection actions clear. Reopen the saved highlight to verify it is still available.
- [x] **QA-12-09 · DeepSeek after key setup.** Reproduce the user's path through the visible settings from the default local mock. Enter and save a DeepSeek key, observe which provider is active, then send a question and a follow-up. Verify the selected DeepSeek model answers and the setting survives restart. Record any step that leaves the mock active or silently substitutes its reply.
