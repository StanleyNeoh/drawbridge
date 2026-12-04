# Task ledger

Use the [task guide](../sections/deep-work/task.md) for state changes and retention. This ledger carries the implementation scope from the [product vision](../../brainstorm/brainstorm.md) and the [task draft](new-tasks.md).

Next task ID — `T-093`

## Tasks

The [packaged Windows review](../review/iterations/2026-12-04-windows-reading-portability.md) verified PDF research and region restoration (T-065), linked cheatsheet edits and stale-edit recovery (T-066), and portable forest links across copies, moves, and replacement files (T-067).

- **T-068 · Check workbench accessibility across the Windows display matrix (blocked)**
  - **Acceptance** — Run the documented Windows display matrix. Verify keyboard access to Explorer, tabs, graph targets, and Markdown proposal controls at the narrow viewport. At 200% Windows scaling, verify Narrator announcements for running and failed jobs, visible focus, and access to controls across supported themes. Record actual Windows scaling, viewport, pane widths, and outcomes for each configuration, including any blocked checks.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Complete a coordinated Windows display and Narrator session for the real OS scaling configurations. Automated native runs cover keyboard input and narrow sizes and use Chromium-forced DPR for some geometry checks. Those runs do not establish actual OS scaling or Narrator behavior. [Windows verification matrix](../../desktop/fixtures/windows/README.md#windows-verification-matrix)

## DeepSeek API support

Drawbridge exposes account file management in Model files and uses the same table in Model calls.

- **T-069 · Inventory DeepSeek API coverage (completed)**
  - **Evidence** — The [first review](../review/iterations/2026-12-04-deepseek-coverage-inventory.md) and [Verified recheck](../review/iterations/2026-12-04-deepseek-coverage-inventory-recheck.md) map the documented endpoint families and major capabilities to baseline coverage, Drawbridge workflows, and rollout milestones. T-083 uses this inventory.
- **T-071 · Add DeepSeek file management transport (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-files-tables-chat-storage.md). Upload, list, retrieve, and delete use host-side credentials and invalidate stale operations. T-074 and T-087 use the transport.
- **T-072 · Add Model files and its dockable detail panel (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-files-tables-chat-storage.md). Native tests covered the table, visibility, cursor pages, account changes, and docked metadata panel. T-074 uses this view.

The [combined review](../review/iterations/2026-12-04-files-tables-chat-storage.md) verified the Model calls migration (T-073).
The [table recheck](../review/iterations/2026-12-04-forest-provider-recheck.md) verified the shared TanStack table (T-070), including the opt-in API and narrow-view keyboard checks.

- **T-074 · Reference a model file in a conversation (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-messages-attachments-review.md). Flash and the Messages document route accept a supported file reference. Native checks covered persistent attachment badges, an expired file, an unmatched account, and an unsupported model. T-087 uses this attachment workflow.

### Implementation defaults

1. **First milestone.** Ship file management, the shared table, and the Model calls migration together. Follow with conversation attachments.
2. **File list scope.** Fetch account metadata pages so search and sorting cover the account. Display progress and give an explicit incomplete state if retrieval fails.
3. **Optional table controls.** Make search, filters, sorting, pagination, and row actions available in both views. Enable additional TanStack controls where they serve a view.
4. **Detail panels.** Start with one panel per file or call, opened to the right on first use and focused wherever it is docked on subsequent opens.

## Markdown child notes

Create editable Markdown notes as children of PDF, Markdown, conversation, and image nodes. The Markdown file holds the note body. Its `.meta/markdown/<id>.json` record holds its location, parent link, and any passage anchor.

`.meta/chat/<id>.json` stores conversation data and the chat's own parent link. Each child node's record owns its relationship and any passage anchor. `.meta/links.json` is the rebuildable parent-to-children lookup.

The [forest review](../review/iterations/2026-12-04-forest-provider-recheck.md) verified Markdown note storage (T-075), Explorer nesting and underscore filtering (T-076), node and passage note creation (T-077), and note portability, editing, and source-loss handling (T-078).

### Child folder rules

- Use the full filename for a PDF or Markdown parent, including its extension. For example, `_paper.pdf_childrens` and `_paper.md_childrens` sit beside their respective files.
- Use `_<conversation-title>_childrens` at the forest root for a conversation. Persist the assigned folder so a generated title or later title change keeps existing notes in place.
- Make folder names Windows-safe. If a candidate collides, add a short stable suffix before `_childrens` and record the resulting path. Move a file-backed parent's child folder with the source when Drawbridge moves it to another directory. Keep the assigned folder name on a source rename and update affected forest-relative paths after a move.

## Forest storage restructure

The four forest-node types are conversation, Markdown, PDF, and image. File Explorer folders organize these nodes. The forest root is their top-level container. User-managed images and Drawbridge-managed screenshots use the same image type.

Use stable IDs for relationships and forest-relative paths for locating files. The child record owns the parent relationship and anchor. Citations and cheatsheet backlinks are references and can appear in the Mind map independently of tree nesting.

| Path | Contents |
| --- | --- |
| `.meta/chat/<id>.json` | Conversation data, including turns, attempts, tree membership, and the conversation's own parent link and anchor when present. |
| `.meta/markdown/<id>.json` | The authoritative metadata record for each Markdown file, including ordinary documents, cheatsheets, and child notes. Holds the stable ID, forest-relative path, optional parent node kind and ID, and any passage anchor or other Markdown-specific metadata. |
| `.meta/pdf/<id>.json` | The authoritative metadata record for each PDF. Holds the stable ID, forest-relative path, optional parent node kind and ID, any passage anchor, and PDF metadata such as the source revision and deletion marker. |
| `.meta/images/<id>.json` | Metadata for both user-managed image files and Drawbridge-managed screenshots. Each record holds the image ID, forest-relative path, storage kind (`user` or `managed`), media type, and source revision. It can also carry a title, dimensions, a parent link, a passage anchor, and source provenance when available. |
| `.meta/markdown/index.json`, `.meta/pdf/index.json`, `.meta/images/index.json` | Rebuildable lookup objects keyed by the complete forest-relative file path, including filename and extension. Each value contains the entity ID and its forest-relative metadata path. The image index covers user files and managed images. |
| `.meta/forest.json` | Storage version, forest ID, settings, resource references, and research tree roots. The root `children` list is rebuilt from visible top-level disk entries and standalone conversations with no assigned folder. Resolve file locations from their metadata records. |
| `.meta/links.json` | Rebuildable lookup keyed by parent node ID. Each parent maps to an array of its direct children with their ID, node kind, title, filename for file-backed nodes, metadata path, and anchor when present. A standalone conversation is a tree root. |
| `.meta/chat/index.json` | Rebuildable conversation summary index keyed by chat ID. |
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

The [storage recheck](../review/iterations/2026-12-04-storage-publication-recheck.md) verified consistent relationships across Explorer, source jumps and the Mind map (T-079), and versioned migration with recovery before publication (T-080). Migration archives legacy standalone highlights, retains attached anchors, and migrates screenshots with their existing IDs. The [first batch](../review/iterations/2026-12-04-files-tables-chat-storage.md) verified moving legacy chat records intact from `.chats` and rebuilding their summary index (T-084).

The [forest review](../review/iterations/2026-12-04-forest-provider-recheck.md) verified image nodes (T-081), including stable identity, user and managed image indexes, and a native region jump after a forest copy.

## Shared node behavior and per-type specifications

Readers can select content in any forest node and attach another forest node to that selection. Text selections use a text anchor. Visual selections use an image-region anchor where the viewer supports region selection. The attached child record stores the parent ID and the anchor, so opening the child can take the reader back to the original selection. Selection alone creates no durable highlight. Parent-child nesting uses one parent per child and prevents cycles.

Each node type defines its available tool calls, the scope of content supplied to the model, and the prompts used with that content. Selection and attachment follow the same model even when the underlying viewer and research behavior differ.

| Node type | Selection and anchor | Context scope |
| --- | --- | --- |
| Conversation | Text within a message, tied to the message ID and revision. | Selected message and relevant ancestor history. |
| Markdown | Text within a document, tied to its revision and text range. | The focused section and additional context from the same file. |
| PDF | Text on a page or a selected page region. | The selected page or region and permitted page expansion. |
| Image | Rectangle within the original image, using normalized bounds and the image revision. | The selected crop. |

The [forest review](../review/iterations/2026-12-04-forest-provider-recheck.md) verified restored text and region anchors and the four node types' tools, prompts, and effective context (T-082).

- **T-083 · Implement the remaining DeepSeek API capabilities (open)**
  - **Acceptance** — Use the coverage inventory to track every documented endpoint to a supported Drawbridge workflow. Verify each supported endpoint and applicable request mode through the intended entry point, including provider capability limits, request and response validation, cancellation, and user-visible errors.
  - **Owner and dependencies** — Coordinator. Depends on T-069, T-071, T-072, T-074, and T-085–T-092.
  - **Next action** — Define when the model can discover additional tools and how a provider-native patch would enter the existing Markdown proposal workflow. The verified endpoint workflows use deterministic provider responses.
  - **Evidence** — [DeepSeek endpoint and capability inventory](../../brainstorm/deepseek-files-table-research.md#drawbridge-workflows) · [Hosted protocols and media recheck](../review/iterations/2026-12-04-provider-protocol-media-recheck.md).

- **T-085 · Show DeepSeek model discovery and balance in settings (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-media-account-review.md). The native Settings flow rendered discovered capabilities and balance and suppressed results for an outdated credential.
- **T-086 · Extend Chat Completions and Responses capabilities (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-protocol-media-recheck.md). Tests covered model-specific streaming, titles, refusals, metadata, usage, interrupted requests, and signed Flash hosted continuations.
- **T-087 · Add Anthropic-compatible Messages and Files (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-protocol-media-recheck.md). Native checks restored hosted results and citations. Wire fixtures covered document and image inputs, signed continuations, and all four Files operations.
- **T-088 · Add standalone DeepSeek Search and Fetch (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-forest-provider-recheck.md). Native Web research stored queries and fetch provenance. Fixtures covered link navigation, cancellation and credential changes.
- **T-089 · Add DeepSeek OCR, transcription, and speech synthesis (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-protocol-media-recheck.md). Native checks covered crop OCR, saved transcription, HTTP and WebSocket playback, credential changes, provider errors, and cancellation on forest switch or shutdown.
- **T-090 · Add DeepSeek beta FIM and prefix completion (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-provider-media-account-review.md). Native Markdown completion exercised both beta API modes, manual acceptance, and interrupt handling.
- **T-091 · Expose explicit OpenAI Responses routing (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-responses-image-search.md). The explicit route supports Flash standard and hosted generation, image and file input, streamed title and usage, and cancellation on protocol change. The selected protocol and cited activity persisted after restart.
- **T-092 · Display hosted image-search results (completed)**
  - **Evidence** — [Verified](../review/iterations/2026-12-04-responses-image-search.md). Image results survived restart and opened by keyboard. The host rejected invalid and unrecorded addresses.
