# DeepSeek API and TanStack React Table research

Documentation checked December 4, 2026. These findings are based on published API contracts and npm metadata.

## DeepSeek API surface

| Area | Documented interface |
| --- | --- |
| Generation | `POST /chat/completions`, `POST /responses`, and `POST /anthropic/v1/messages` on `api.deepseek.com`. The first two use bearer auth, and Messages examples use `x-api-key`. DeepSeek Responses requires the caller to send conversation history on each turn. [API quick start](https://api-docs.deepseek.com/), [chatbot protocol map](https://api-docs.deepseek.com/guides/build_a_chatbot/), [Responses reference](https://api-docs.deepseek.com/api/create-response/) |
| Models and account | `GET /models` provides model IDs, modality, token limits, effort and per-protocol capabilities. The current model names are `deepseek-flash` (text and image input) and `deepseek-v4-pro` (text input). `GET /user/balance` returns balance and availability. [Models endpoint](https://api-docs.deepseek.com/api/list-models/), [models and pricing](https://api-docs.deepseek.com/quick_start/pricing/), [balance endpoint](https://api-docs.deepseek.com/api/get-user-balance/) |
| Generation capabilities | Thinking, multi-turn context, function calls, JSON output, context caching, beta prefix/FIM completion and Flash vision. The Flash chatbot features include hosted search and URL reading with citations, file input, content safety, title generation and user metadata. Responses also documents Pro `web_search` and Flash client-executed `tool_search`. [Capability guides](https://api-docs.deepseek.com/guides/build_a_chatbot/), [Responses tools](https://api-docs.deepseek.com/api/create-response/) |
| Standalone tools | `POST /v1/tools/search` (structured web results), `/v1/tools/fetch` (page Markdown), `/v1/tools/ocr` (page-by-page recognition output), `/v1/tools/asr` (speech transcription), and `/v1/tools/tts` (speech synthesis, also via WebSocket). The OCR endpoint returns results directly. [Search and Fetch](https://api-docs.deepseek.com/guides/search/), [OCR](https://api-docs.deepseek.com/guides/ocr/), [ASR](https://api-docs.deepseek.com/guides/asr/), [TTS](https://api-docs.deepseek.com/api/tts/) |
| Beta completions | `POST /beta/chat/completions` can continue a supplied assistant prefix if the final message has `prefix: true`. `POST /beta/completions` fills between a prompt and an optional suffix, with up to 4K output tokens in non-thinking mode. [Chat prefix](https://api-docs.deepseek.com/guides/chat_prefix_completion/), [fill in the middle](https://api-docs.deepseek.com/guides/fim_completion/), [model capabilities](https://api-docs.deepseek.com/quick_start/pricing/) |

## Drawbridge workflows

| Endpoint family | Entry point and request modes |
| --- | --- |
| Chat Completions | Conversation replies and Markdown edit proposals through the OpenAI-compatible setting. Flash adds selected image input, model-file references, and hosted search and URL reading. |
| Responses | Choose OpenAI Responses in Chat model settings for explicit Responses generation. Flash supports crop and file inputs, search and URL reading with citations. Pro hosted research also uses Responses in the default routing. |
| Messages and Anthropic Files | Choose Anthropic Messages in Chat model settings. Flash supports image and document input, search and URL reading with citations, and the matching Files protocol in Model files. Open a recorded image-search result from the conversation’s Activity. |
| Files | Use Model files for upload, cursor-based listing, metadata, and deletion. Attach an uploaded file from a Flash conversation. |
| Models and balance | Use Refresh DeepSeek account in Chat model settings. |
| Search and Fetch | Run an explicit search or open an eligible URL in Web research. The saved results retain their provenance in the forest. |
| OCR and ASR | Recognize a selected crop or fixture file. Transcribe a chosen audio file and save the result as Markdown. |
| TTS | Synthesize text for playback using HTTP or the WebSocket option. |
| Beta Chat Completions and FIM | Request a Markdown suggestion at the end of a document or at a cursor with text on both sides. Accept the suggestion explicitly. |

The [active ledger](../workflow/work/TASKS.md#deepseek-api-support) tracks independent verification. Deferred client-side tool loading and provider-native `apply_patch` still need workflow decisions about which tools can be discovered and how proposed edits reach the existing Markdown review UI. [Responses API](https://api-docs.deepseek.com/api/create-response/) · [Deferred tool loading](https://api-docs.deepseek.com/guides/tool_calls/#deferred-tool-loading) · [Image search](https://api-docs.deepseek.com/guides/web_tools/#image-search)

## DeepSeek Files API

- `POST /files` uploads multipart data, `GET /files` lists files, `GET /files/{file_id}` retrieves metadata, and `DELETE /files/{file_id}` deletes a file. Metadata includes ID, filename, byte size, creation time, purpose and optional expiration. Listing supports `after`, `limit` (1–1,000), `order` by creation time, and `purpose`, with `last_id` and `has_more` in the response. [Files guide](https://api-docs.deepseek.com/guides/files_api/), [upload schema](https://api-docs.deepseek.com/api/create-file/)
- Upload with `user_data` for supported image, plain-text, spreadsheet and ebook formats. For PDF, Word, PowerPoint and supported scan images, send `text_recognition` for text or `rich_layout_recognition` for text plus detected figures. Send `purpose` before `file`. Document parsing finishes before the upload returns a usable file ID. DeepSeek does not expose downloads of the original or the parsing output. The standalone OCR API can return page recognition output separately. [Upload purposes](https://api-docs.deepseek.com/guides/files_api/#upload-a-file), [file parsing](https://api-docs.deepseek.com/guides/document_parsing/), [OCR response](https://api-docs.deepseek.com/guides/ocr/#response)
- Reference a document in a user message with `deepseek-flash`. Chat Completions takes a `file` block containing `file_id`, Responses takes `input_file`, and Messages takes `document` with `source.type: file` and `source.file_id`. Anthropic-compatible Files operations use `/anthropic/v1/files` and `anthropic-beta: files-api-2025-04-14`. The same header is required for file references in Messages. Anthropic-compatible listing has `after_id` and `before_id` cursors, and its metadata uses `size_bytes` and RFC 3339 timestamps. [Document reference formats](https://api-docs.deepseek.com/guides/document_parsing/#step-2-reference-a-document-in-chat), [Anthropic-compatible Files API](https://api-docs.deepseek.com/guides/files_api/#anthropic-compatible-files-api)
- Files are shared across keys on the same DeepSeek account and accessible from either protocol family. The filename limit is 512 bytes, with 25 GiB and 10,000 stored files per account. Upload caps are 64 MiB for vision images, 100 MiB for parsed documents, and 32 MiB for plain text, spreadsheets and ebooks. The optional lifetime ranges from 1 hour to 30 days, with permanent storage by default. [File ownership](https://api-docs.deepseek.com/guides/files_api/#use-an-uploaded-file-in-a-chat-request), [storage limits](https://api-docs.deepseek.com/guides/files_api/#limits)
- Document parsing supports up to 1,000 pages, allows 120 seconds each for upload and parsing, and allows 15 simultaneous document uploads per account. A disconnected upload can still finish and be billed. Each chat request may include up to 20 document references totaling 8 MiB of text, counting repeats. Parsing is charged per page upon success, and each chat request is billed for document input tokens. Plain text, spreadsheet and ebook uploads have no separate upload charge. [File parsing limits and billing](https://api-docs.deepseek.com/guides/document_parsing/)

## TanStack React Table

The npm `latest` tag is `9.3.1`. To install that exact version, use `npm install @tanstack/react-table@9.3.1`. The v9 React entry point exports `useTable`, `tableFeatures`, the `ColumnDef` type, feature objects and row-model factories. Use `table.FlexRender` when rendering cells or headers with React. [npm versions](https://www.npmjs.com/package/@tanstack/react-table?activeTab=versions), [React quick start](https://tanstack.com/table/latest/docs/framework/react/quick-start)

| Stock capabilities | v9 feature exports |
| --- | --- |
| Cell selection and spanning | `cellSelectionFeature`, `cellSpanningFeature` |
| Column filtering, faceting and grouping | `columnFilteringFeature`, `columnFacetingFeature`, `columnGroupingFeature` |
| Column ordering, pinning and visibility | `columnOrderingFeature`, `columnPinningFeature`, `columnVisibilityFeature` |
| Column sizing and interactive resizing | `columnSizingFeature`, `columnResizingFeature` |
| Global filtering | `globalFilteringFeature` |
| Row aggregation and expansion | `rowAggregationFeature`, `rowExpandingFeature` |
| Row pagination, pinning, selection and sorting | `rowPaginationFeature`, `rowPinningFeature`, `rowSelectionFeature`, `rowSortingFeature` |

These are all 17 entries in `stockFeatures`. `tableFeatures` registers features. Factories such as `createFilteredRowModel`, `createSortedRowModel` and `createPaginatedRowModel` opt into client-side processing. Server-side operations can use feature state with manual processing. Fuzzy filtering is a recipe, virtualization uses TanStack Virtual, and custom plugins can extend table state and APIs. The application supplies markup, styling and controls. [Feature inventory and registration](https://tanstack.com/table/latest/docs/guide/features), [headless rendering and composition](https://tanstack.com/table/latest/docs/overview)
