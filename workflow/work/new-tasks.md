# Draft task ledger

These proposals follow the [task guide](../sections/deep-work/task.md). Reconcile draft IDs with the [active ledger](TASKS.md) before moving entries over.

Next task ID — `T-083`

## Tasks

- **T-065 · Verify the PDF research workflow (queued)**
  - **Acceptance** — In a Windows x64 build, open the public-paper fixture, save a note, ask about a selection, and return to the PDF while the answer runs. Branch from an answer, jump to the exact parent message and the original PDF passage, then repeat those jumps after reopening the forest. Use the scanned-page fixture to verify that the saved region and its highlight reopen at the correct bounds.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Prepare a scratch forest using the [Windows fixtures](../../desktop/fixtures/windows/README.md#selections).
- **T-066 · Verify the linked cheatsheet and Markdown edit workflow (queued)**
  - **Acceptance** — Use `/rasterise` to create a Markdown cheatsheet, follow its backlink to the source conversation, and ask a question from a selection in the cheatsheet. Start a Markdown task from a selection, refine two proposed changes in the task conversation, and accept one. Confirm that the accepted change persists after reopening and that the other change remains unapplied. Run `STALE-01` to verify that accepting a disjoint proposal and undoing it preserves a manual edit.
  - **Owner and dependencies** — Unassigned. Uses the verified source conversation from T-065.
  - **Next action** — Use the local mock for the independent proposal and stale-edit checks. [Fault fixtures](../../desktop/fixtures/windows/README.md#fault-cases)
- **T-067 · Verify saved relationships after copying a forest (queued)**
  - **Acceptance** — Copy the forest containing the note, conversation branch, and edited cheatsheet to a new path. Open the copy in a fresh Windows profile. Confirm that the edited file and note survive and that the PDF anchor, branch parent, and cheatsheet backlink resolve inside the copy. Run `MOVE-02` and `REPLACE-01` to verify that the app preserves the saved excerpt and reports ambiguous or unavailable sources.
  - **Owner and dependencies** — Unassigned. Uses the forest produced by T-065 and T-066.
  - **Next action** — Close Drawbridge and copy the entire forest, including hidden metadata and conversation directories. [Portability instructions](../../desktop/README.md#open-or-move-a-forest)
- **T-068 · Check workbench accessibility across the Windows display matrix (queued)**
  - **Acceptance** — Run the documented Windows display matrix. Verify keyboard access to Explorer, tabs, graph targets, and Markdown proposal controls at the narrow viewport. At 200% Windows scaling, verify Narrator announcements for running and failed jobs, visible focus, and access to controls across supported themes. Record actual Windows scaling, viewport, pane widths, and outcomes for each configuration, including any blocked checks.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Compare existing evidence with the matrix and schedule the configurations that still need coverage. [Windows verification matrix](../../desktop/fixtures/windows/README.md#windows-verification-matrix)

## DeepSeek API support

**Proposed destination.** Define how Drawbridge will expose the documented DeepSeek APIs, starting with account file management and a shared table for Model files and Model calls.

- **T-069 · Inventory DeepSeek API coverage (queued)**
  - **Acceptance** — Map the documented endpoints and major capabilities to Drawbridge workflows, current code and tests, missing support, and rollout milestones. Include Chat Completions, Responses, Anthropic Messages, Files, model discovery, balance, standalone Search, Fetch, OCR, speech transcription and synthesis, and beta FIM and chat prefix completion. Identify which capabilities need a visible workflow and which can share one through different protocols.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Define what counts as supported for each API. [DeepSeek API reference](https://api-docs.deepseek.com/api/deepseek-api/)
- **T-070 · Build the shared TanStack table (queued)**
  - **Acceptance** — Install the React adapter in `desktop` with Bun and pin the verified release. Build a typed shared component with stable row IDs, keyboard-accessible action buttons, global search, per-column filters, sorting, and pagination. Verify that filtering and sorting cover the declared dataset before UI pagination. Define opt-in support for faceting, grouping and aggregation, expansion, row selection and pinning, cell selection and spanning, and column ordering, sizing, resizing, visibility, and pinning. Evaluate fuzzy search and virtual scrolling separately. Check keyboard focus and operation in narrow docked panels.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — From `desktop`, use `bun add --exact @tanstack/react-table@9.3.1` when implementation begins. Import `useTable`, `tableFeatures`, and the `ColumnDef` type from the adapter. Register the needed row models and render headers and cells with `table.FlexRender`. [DeepSeek and TanStack research](../../brainstorm/deepseek-files-table-research.md)
- **T-071 · Add DeepSeek file management transport (queued)**
  - **Acceptance** — Use the configured DeepSeek credential in the desktop host for upload, cursor-based list, metadata retrieval, and deletion. Verify upload purpose, document field ordering, optional expiration, and mapped provider errors. Verify that a stale response after a credential change cannot populate the new account view. Exercise all four operations with deterministic tests.
  - **Owner and dependencies** — Unassigned. No task dependencies for the first transport.
  - **Next action** — Agree on the first transport and how the renderer receives cursor pages. [DeepSeek Files API](https://api-docs.deepseek.com/guides/files_api/)
- **T-072 · Add Model files and its dockable detail panel (queued)**
  - **Acceptance** — Open or focus **Model files** from **Views**. Show filename, file ID, purpose, size, creation, and expiry in the shared table. Upload a chosen local file, refresh the list, and confirm deletion using the file's name and ID. A row button opens or focuses a separate dockable panel to the right with current metadata. Verify loading, empty, credential, error, and deleted or expired file states. Search and sort must respect the agreed account-wide behavior across provider pages.
  - **Owner and dependencies** — Unassigned. Depends on the shared table and file management transport.
  - **Next action** — Decide how account-wide search works with DeepSeek's cursor API. [List Files](https://api-docs.deepseek.com/api/list-files/)
- **T-073 · Migrate Model calls to the shared table (queued)**
  - **Acceptance** — Open **Model calls** from **Views** using the shared table. Preserve access from conversation Debug, selection of an existing call, history clearing, and request and response inspection in raw and structured JSON. A row action opens or focuses a separate dockable detail panel to the right. Verify table controls while live calls arrive and confirm the selected call still opens after sorting or filtering.
  - **Owner and dependencies** — Unassigned. Depends on the shared table.
  - **Next action** — Confirm whether the existing global Debug menu entry stays as a shortcut and what call scope the Views entry should open.
- **T-074 · Reference a model file in a conversation (queued)**
  - **Acceptance** — If included in the first milestone, explicitly attach an uploaded file to a supported DeepSeek Flash request using its file ID. Show the attachment on the message and report expired, deleted, or unsupported-model cases. Verify that reopening or moving a forest preserves the attachment reference and surfaces when the configured account cannot resolve it.
  - **Owner and dependencies** — Unassigned. Depends on the file transport and the attachment scope decision.
  - **Next action** — Decide where the reader picks the file and which conversation protocols support it in the first milestone. [Files in chat requests](https://api-docs.deepseek.com/guides/files_api/#use-an-uploaded-file-in-a-chat-request)

### Decisions to discuss

1. **First milestone.** Ship file management, the shared table, and the Model calls migration together. Decide whether using an uploaded file in a conversation is part of that milestone.
2. **File list scope.** Fetch all account metadata pages on demand so search and sorting cover every loaded account file. Display progress and give an explicit incomplete state if retrieval fails. DeepSeek provides cursor pagination and limited server-side filtering and ordering.
3. **Optional table controls.** Make search, filters, sorting, pagination, and row actions available in both views. Choose additional TanStack controls per view after reviewing the feature inventory.
4. **Detail panels.** Start with one panel per file or call, opened to the right on first use and focused wherever it is docked on subsequent opens.

## Markdown child notes

**Proposed destination.** Create editable Markdown notes as children of PDF, Markdown, and conversation nodes. The Markdown file holds the note body. Its `.meta/markdown/<id>.json` record holds its metadata, including its location, parent link, and any passage anchor.

`.meta/chat/<id>.json` stores conversation data and the chat's own parent link. Each child node's record owns its relationship and any passage anchor. `.meta/links.json` is the rebuildable parent-to-children lookup.

- **T-075 · Store child notes as Markdown files (queued)**
  - **Acceptance** — Save each new note as a regular `.md` file in the parent's assigned child folder. Record its stable ID, forest-relative path, parent node kind and ID, and any passage anchor in `.meta/markdown/<id>.json`. Verify duplicate parent names, Windows-safe paths, reopening a copied forest, and recovery if the file or metadata write fails.
  - **Owner and dependencies** — Unassigned. Depends on the versioned forest storage contract.
  - **Next action** — Allocate child folders using the rules below and persist each assignment in the parent record.
- **T-076 · Show linked child notes in File Explorer (queued)**
  - **Acceptance** — Hide physical files and folders whose names start with `_` from File Explorer, including nested paths. Read `.meta/links.json` to show linked child notes directly beneath their parent PDF, Markdown, or conversation. A note appears once and opens in the regular Markdown editor. Verify that a hidden directory containing an unlinked Markdown file contributes no Explorer row and that a linked note still opens from its parent.
  - **Owner and dependencies** — Unassigned. Depends on the child note link contract.
  - **Next action** — Apply the prefix rule to physical Explorer entries and verify that linked children remain visible through their parents.
- **T-077 · Add child notes from node and passage menus (queued)**
  - **Acceptance** — Right-click a PDF, Markdown, or conversation node in Explorer and choose **Add note** to start a child note. From a selected passage, use **Add note** to save a child Markdown file with a link back to that passage. Require non-whitespace note content before saving. Remove the standalone highlight action and the empty-note highlight shortcut. Verify that blank or canceled submissions create neither a note nor a saved anchor. Verify that editing updates the Markdown file and that jumping back restores the selected text or region.
  - **Owner and dependencies** — Unassigned. Depends on Markdown storage and Explorer integration.
  - **Next action** — Reuse the existing note actions and remove their standalone highlight write path.
- **T-078 · Preserve child notes through forest changes (queued)**
  - **Acceptance** — Reopen a forest containing existing notes and verify that their text and anchors remain accessible. Rename or move a parent and confirm its children still open without duplicates. Cover deletion previews, missing child files, and copying the forest to another path. Keep a note readable when its parent cannot be resolved and show the saved anchor as unavailable.
  - **Owner and dependencies** — Unassigned. Depends on child note storage and the versioned migration.
  - **Next action** — Verify lifecycle behavior on an existing forest after the versioned migration.

### Child folder rules

- Use the full filename for a PDF or Markdown parent, including its extension. For example, `_paper.pdf_childrens` and `_paper.md_childrens` sit beside their respective files.
- Use `_<conversation-title>_childrens` at the forest root for a conversation. Persist the assigned folder so a generated title or later title change keeps existing notes in place.
- Make folder names Windows-safe. If a candidate collides, add a short stable suffix before `_childrens` and record the resulting path. Move a file-backed parent's child folder with the source when Drawbridge moves it to another directory. Keep the assigned folder name on a source rename and update affected forest-relative paths after a move.

## Forest storage restructure

The four forest-node types are conversation, Markdown, PDF, and image. File Explorer folders organize these nodes. The forest root is their top-level container. User-managed images and Drawbridge-managed screenshots use the same image type.

Use stable IDs for relationships and forest-relative paths for locating files. The child record owns the parent relationship and anchor. Citations and cheatsheet backlinks are references and can appear in the Mind map independently of tree nesting.

| Path | Proposed contents |
| --- | --- |
| `.meta/chat/<id>.json` | Conversation data, including turns, attempts, tree membership, and the conversation's own parent link and anchor when present. |
| `.meta/markdown/<id>.json` | The authoritative metadata record for each Markdown file, including ordinary documents, cheatsheets, and child notes. Holds the stable ID, forest-relative path, optional parent node kind and ID, and any passage anchor or other Markdown-specific metadata. |
| `.meta/pdf/<id>.json` | The authoritative metadata record for each PDF. Holds the stable ID, forest-relative path, optional parent node kind and ID, any passage anchor, and PDF metadata such as the source revision and deletion marker. |
| `.meta/images/<id>.json` | Metadata for both user-managed image files and Drawbridge-managed screenshots. Each record holds the image ID, forest-relative path, storage kind (`user` or `managed`), media type, and source revision. It can also carry a title, dimensions, a parent link, and source provenance when available. |
| `.meta/markdown/index.json`, `.meta/pdf/index.json`, `.meta/images/index.json` | Rebuildable lookup objects keyed by the complete forest-relative file path, including filename and extension. Each value contains the entity ID and its forest-relative metadata path. The image index covers user files and managed images. |
| `.meta/forest.json` | Storage version, forest ID, settings, resource references, and tree roots. Store node references by ID and resolve file locations from their metadata records. |
| `.meta/links.json` | Rebuildable lookup keyed by parent node ID. Each parent maps to an array of its direct children with their ID, node kind, title, filename for file-backed nodes, metadata path, and anchor when present. A standalone conversation is a tree root. |
| `.meta/chat-index.json` | Rebuildable conversation index derived from chat records. |
| `.meta/image-store/<id>.png` | Image bytes for Drawbridge-managed PDF region screenshots. Their metadata lives in `.meta/images/<id>.json`, the same place as metadata for user images. |
| `.meta/` recovery files | Manifest backups and pending operation journals, including storage migration recovery. |
| `_<forestnode>_childrens/*.md` | Editable note content in the assigned child folder. File-backed parents get a sibling folder. Conversation child folders sit at the forest root. |

Example entry in `.meta/pdf/index.json`:

```json
{
  "papers/attention.pdf": {
    "id": "b71ef051-627f-4df2-8d7d-f5f164cc1257",
    "metaPath": ".meta/pdf/b71ef051-627f-4df2-8d7d-f5f164cc1257.json"
  }
}
```

Use slash-delimited paths relative to the forest root for both the key and `metaPath`. Compare paths using Drawbridge's Windows path rules. On a source rename or move, update the file record's location and refresh the index while preserving the entity ID and `metaPath`. Keep Markdown child notes in the Markdown index. If a file moved outside Drawbridge has multiple matching candidates, preserve its relationship and show the ambiguity.

Build `.meta/links.json` from the child records for Explorer and the Mind map. Resolve deeper branches through each child's own entry. Read the current anchor from the child record when jumping to a passage. Refresh affected summaries when a child is created, renamed, moved, re-anchored, or deleted, including when a generated conversation title arrives.

A user image such as `figures/chart.png` stays at that path and can open as a forest node. Drawbridge saves a captured PDF region in the managed image store and resolves its existing screenshot ID through the corresponding image metadata record. Managed screenshots are available through their saved anchors or evidence. Explorer's physical file listing excludes the managed store.

- **T-079 · Define the versioned forest storage contract (queued)**
  - **Acceptance** — Resolve each node and its parent by stable ID and each file location through its own record. Verify that tree navigation, Explorer nesting, passage jumps, and the Mind map resolve the same relationships. Remove or corrupt the generated indexes and verify they rebuild from the records, preserving branch anchors.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Verify the path lookups for identical filenames in different folders, case-only renames, directory moves, ambiguous external moves, and forest copies. Exercise folder-name collisions on Windows.
- **T-080 · Migrate existing forests to the new storage contract (queued)**
  - **Acceptance** — Open a version 1 forest through the normal app entry point. Migrate conversation records from `.chats/<id>.json` to `.meta/chat/<id>.json`, preserving IDs, turns, branch parent links, and anchors. Move PDF and Markdown metadata to per-file records while preserving resource IDs, paths, revisions, and deletion markers. Convert existing note bodies to Markdown and preserve their IDs, titles, anchors, and screenshot references. Write and verify the new records before publishing the rebuilt indexes and committing the storage version. Verify that an interrupted migration can resume without duplicating records or losing data, and that a copied migrated forest opens with its links intact.
  - **Owner and dependencies** — Unassigned. Depends on the versioned forest storage contract and Markdown child note storage.
  - **Legacy standalone highlights** — Retain the original `.meta/anchors/<id>.json` records in the migration backup and omit them from the active layout. Preserve passage anchors on notes and conversations and every screenshot still referenced by a retained record. Verify that legacy standalone highlights no longer appear and that saved note and chat passage jumps still work.
  - **Existing screenshots** — Migrate referenced PNGs from `.meta/screenshots/<id>.png` to `.meta/image-store/<id>.png`. Create their image metadata and index entries using the same IDs. Verify that reopening the forest still opens the original crop and resolves it for research context.
  - **Next action** — Reuse the store's journal pattern and verify the migration against a copy of the existing portable forest fixture.

- **T-081 · Register image nodes and unify image metadata (queued)**
  - **Acceptance** — Discover supported user image files in the forest, give each image a stable ID, and show and open it as an image node in Explorer. Preserve its ID and relationships when Drawbridge renames or moves it. Store managed PDF region captures in the image store and give both storage kinds the same metadata and path lookup contract. Verify that corrupt or missing image indexes rebuild from the metadata, that managed captures remain retrievable from their anchors, and that copying the forest preserves access to both kinds.
  - **Owner and dependencies** — Unassigned. Depends on the versioned forest storage contract.
  - **Next action** — Decide the first supported image formats and which image node actions are available at launch.

## Shared node behavior and per-type specifications

Readers can select content in any forest node and attach another forest node to that selection. Text selections use a text anchor. Visual selections use an image-region anchor where the viewer supports region selection. The attached child record stores the parent ID and the anchor, so opening the child can take the reader back to the original selection. Selection alone creates no durable highlight. Parent-child nesting uses one parent per child and prevents cycles.

Each node type defines its available tool calls, the scope of content supplied to the model, and the prompts used with that content. Selection and attachment follow the same model even when the underlying viewer and research behavior differ.

| Node type | Selection and anchor | Context scope to specify |
| --- | --- | --- |
| Conversation | Text within a message, tied to the message ID and revision. | Selected message and relevant ancestor history. |
| Markdown | Text within a document, tied to its revision and text range. | Surrounding Markdown section and permitted expansion. |
| PDF | Text on a page or a selected page region. | The selected page or region and permitted page expansion. |
| Image | Rectangle within the original image, using normalized bounds and the image revision. | Selected crop, with access to the full image to be decided. |

- **T-082 · Define shared node anchoring and per-type research behavior (queued)**
  - **Acceptance** — Verify that a selection from each of the four node types can anchor a child and that reopening the forest restores the correct selection. Preserve the saved anchor when the current source cannot resolve it. Define and verify each node type's available tool calls, effective context scope, and prompt instructions. Confirm that the model request uses the source node's effective scope and tools for anchored research.
  - **Owner and dependencies** — Unassigned. Depends on the versioned forest storage contract and image node support.
  - **Next action** — Extend the existing node registry for image regions. Decide which attachment actions create a new child versus link an existing node, and define each node's tool, context, and prompt behavior before exposing those actions.
