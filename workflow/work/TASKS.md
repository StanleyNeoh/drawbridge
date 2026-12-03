# Task ledger

Use the [task guide](../sections/deep-work/task.md) for entries, state changes, and retention.

Next task ID — `T-029`

## Tasks

- **T-018 · Make chat completion notifications dismissible (queued)**
  - **Acceptance** — Complete a chat response and verify that its notification can be dismissed.
- **T-019 · Route inline citations to their evidence (queued)**
  - **Acceptance** — Clicking a citation with one local evidence item opens the PDF, Markdown file, or chat, jumps to the cited passage, and highlights it. Clicking a local citation with multiple evidence items opens a draggable, resizable overlay with a table of evidence. Clicking a row opens the corresponding source, jumps to the passage, and highlights it. Clicking a web citation opens the original website immediately, and hovering shows its URL.
- **T-020 · Remove source display and pinning from chat (queued)**
  - **Acceptance** — Chat responses omit the Sources section and Pin sources control. Evidence remains accessible through inline citations. Coordinate with T-019 so evidence remains reachable when the section is removed.
- **T-021 · Improve activity formatting (queued)**
  - **Acceptance** — Activity entries use consistent spacing and typography, and their labels, status, and details are easy to distinguish. Check the display with multiple entries and long details.
- **T-022 · Prioritize the focus tag for ambiguous questions (queued)**
  - **Acceptance** — The shared research instructions, including on the hosted path in T-028, use the passage, image region, or chat text marked by `<focus>` as the subject of an ambiguous question such as “What is this?”, “Explain this?”, or “Explain?”. Verify that the model can use surrounding context and follows an explicitly named subject when supplied.
- **T-023 · Replace overlay Close buttons with a top-right X (queued)**
  - **Acceptance** — Overlays with a text Close button use a top-right X with an accessible Close label. Verify that activating it dismisses the overlay.
- **T-024 · Make the raw view movable and resizable (queued)**
  - **Acceptance** — The raw view opens in a draggable, resizable overlay. Expand all and Collapse all apply to every expandable node in the raw view.
- **T-025 · Add file rename and delete to the Explorer context menu (queued)**
  - **Acceptance** — Right-clicking a file in Explorer offers Rename and Delete. Each action opens an overlay for the selected file. Verify that completing either action updates the file and Explorer, and that canceling leaves the file untouched.
- **T-026 · Show file extensions and folder tags in Explorer (queued)**
  - **Acceptance** — Explorer displays a file’s extension as its tag for files other than PDF and Markdown, and displays a `folder` tag for folders. Verify that PDF and Markdown retain their existing tags.
- **T-027 · Enforce the response schema and document callable tools in the system prompt (queued)**
  - **Acceptance** — Use the proposed Web tool system prompt on the first hosted request and every hosted follow-up. Preserve its Markdown and LaTeX conventions, the `<focus>` subject rule from T-022, optional hosted search, and native web citations beside the claims they support. Cite original local sources for factual claims and chat history for what was said.
  - **Acceptance** — The prompt specifies two response forms. A context request consists solely of an unfenced `<drawbridge>` block with expansion calls and an empty `localCitations` array. A final response consists of Markdown followed by exactly one unfenced `<drawbridge>` block with local citations or an empty array, and no tool calls. Include the proposed PDF page-range example in the prompt. Each local citation uses an `answerQuote` that occurs verbatim exactly once in the answer and groups one or more evidence items. Each item uses a supplied `sourceId` or `messageRef` and the shortest supporting verbatim quote. Allow a null quote only for a supplied image region.
  - **Acceptance** — Embed the actual JSON Schema for each structured response in its system prompt, including the hosted `<drawbridge>` metadata block and the separate citation-resolution response. Validate responses in Drawbridge against the corresponding schema before executing tool calls or applying citations. Verify acceptance of valid responses and rejection of malformed metadata, unsupported calls, and invalid citation references.
  - **Acceptance** — Document each available callable tool in the prompt for its supported path, using the registered names and arguments. Hosted research exposes `expand_source_context` with a supplied `sourceId` and an inclusive, one-based PDF page or Markdown line range. Document the Markdown creation capability on its applicable path and verify its tool name against the implementation, which currently uses `create_cheatsheet` for cheatsheet creation. Verify that the removed `search_forest` call is absent from the prompts and schemas and is rejected by the parser.
- **T-028 · Label web tool and citation resolution responses and assemble the final reply (queued)**
  - **Acceptance** — On the hosted research path, send the initial local evidence and conversation history with web tools enabled from the first request. DeepSeek decides whether to search. When a response contains only a valid `<drawbridge>` block with context expansion calls and no citations, retrieve the permitted ranges or report why they are unavailable, then send a web-enabled follow-up. The turn can finish in one model request when the initial context is enough and citations can be resolved locally.
  - **Acceptance** — The final **Web tool** response returns Markdown with native web annotations followed by one `<drawbridge>` block containing `localCitations` and an empty `toolCalls` array. A local citation ties a verbatim claim in the answer to one or more supplied source or message references. Parse and validate the block, strip it from the displayed answer, and verify that native web annotations and local jump targets still point to the correct text.
  - **Acceptance** — In **Raw response**, label each web-enabled round **Response N · Web tool**, whether or not DeepSeek ran a search, and label separate citation-resolution responses **Response N · Citation resolution**. The last **Web tool** response supplies the final answer text and citations. Run a separate citation-resolution request only when needed, and merge its results into the citations for that same answer. Verify a one-request turn, multiple context rounds, and a turn that needs citation resolution.
  - **Owner and dependencies** — Coordinate the hosted prompt and validation with T-022 and T-027.
  - **Evidence** — The standalone removal of `search_forest` passed the build, type check, 41 automated tests, and native Electron smoke for selected Markdown context and exact local and web citations.
