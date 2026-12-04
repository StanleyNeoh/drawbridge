# Drawbridge desktop

Drawbridge opens local research folders on Windows x64. Forest nodes are conversations, Markdown documents, PDFs, and images. A Markdown document can be a root node or be attached to a parent node.

## Install and open Drawbridge

Extract the entire ZIP to a writable local folder and open `Drawbridge.exe` from that folder. Keep the files and subfolders together. The archive is a portable installation and includes its runtime. The Windows x64 package was tested on Windows 11 Home 26H2, build 26300.10075. Other Windows versions and ARM64 are unverified.

## Open or move a forest

Choose **Open forest** and select a local folder containing Markdown files or PDFs. Use **Open example paper** to open the bundled reading guide and *Attention Is All You Need*. Home lists the most recent forest and lets you resume it. Click **Drawbridge** in the title bar to return to Home.

To move a forest, close Drawbridge and copy the entire forest folder, including `.meta` and the hidden child folders. Use **Open forest** to open the copy, then check references and saved conversations. The copied forest carries Markdown documents, screenshots, conversations, and source context settings. Drawbridge stores its window layout, recent forest, appearance, and DeepSeek settings in your Windows profile. Set up the provider again when opening the forest under a fresh profile.

## Workbench controls

Open **Settings** (the gear in the top bar) and select **Appearance** to choose **Light** or **Dark**. The desktop profile remembers your choice on restart. The Settings tab can share a group with other tabs and move between the workbench and a detached window.

Use **Documentation** beside the gear to browse or search the user guide and tool schemas. **Views** reopens File Explorer or Documentation. The collapse button for a docked group leaves a labeled button that restores the group and its tabs.

Use **Detach panel** in any group's title bar to move its open tabs to a separate window. Use **Dock panel** to return the group to the workbench. Use **Enter fullscreen** or **Exit fullscreen** to switch between fullscreen and the previous layout.

Drag tabs to split or rearrange the workbench. Scroll along the title bar to reach tabs that extend past the window controls. With a tab active, **Ctrl+Alt+Right** docks it to the right and **Ctrl+Alt+Down** docks it below. Drag a divider or press **Alt+Shift+Arrow** to resize the active group.

File Explorer remembers the width you choose when it occupies its own dock group. If the nearby groups need more room, Explorer moves to the collapsed windows rail and reopens when space returns. If you collapse it yourself, it stays in the rail until you reopen it.

Hold **Ctrl** and roll the mouse wheel to zoom a PDF. **Scroll page** scrolls continuously across page boundaries. **Turn pages** scrolls within a page and moves to the next or previous page when you reach its edge.

Expand a node in Explorer to see its attached documents and conversations. **unanchored** marks a conversation attached to its parent as a whole. **anchored** marks a conversation attached to a specific location in its parent. Right-click a node and choose **Add Markdown document** to attach a document to the node as a whole. Explorer hides disk entries whose names start with `_` and shows attached documents under their parents. Right-click the background to add a file or folder. Drag files, folders, and standalone chats between folders or onto the Explorer background to move them to the root.

Press **Enter** to send and **Shift+Enter** for a new line. Assistant replies display Markdown and math. You can branch from selected words in a formatted reply.

## Research in a forest

Open a PDF, select a passage and right-click. Choose **Add Markdown document** to create a document anchored to the passage. Choose **Explain this** and enter a question to start an anchored conversation. Select text in an answer to start an anchored conversation. Use **Jump to anchor** to return to the selected passage. Enter `/rasterise Attention mechanisms as notes/attention.md` in an existing conversation to create a cheat sheet. Use **Search** and **Mind map** to explore relationships. In Search, choose **Organize library** to edit a library title or move an entry to another library folder.

The first question appears as the conversation label while the selected model generates a shorter title. Use **Rename conversation** to edit the title and **Bookmark conversation** to toggle the saved bookmark. The **Debug** icon shows Provider traffic for the Conversation since its tab opened.

In an image or scanned PDF, choose **Select region** and drag around the relevant material. Choose **Add Markdown document**, ask about the crop with **DeepSeek Flash**, or choose **Recognize text with DeepSeek**. Drawbridge stores managed crops as PNGs under `.meta/image-store` and keeps their metadata in `.meta/images`. User images remain in their original folders.

In Markdown Edit mode, select text, right-click it, and choose **Add task**. **Shift+F10** opens the same menu from the keyboard. With the local mock, a request such as `Replace "first phrase" with "replacement" and replace "second phrase" with "revision"` proposes two independently reviewable edits. To edit repeated text, select the occurrence you want to change. Choose **Suggest** or press **Alt+/** to request a continuation. **Tab** accepts it and **Escape** dismisses it. **Preview** renders Markdown headings, inline formatting and math. In Preview, right-click a selection to create an anchored Markdown document or ask about the passage. **Alt+Enter** follows a forest-relative Markdown hyperlink under the cursor.

To extract a section, select it in Edit mode, choose **Add task**, and ask `Factor out this section into "notes/results.md"`. The destination is a new Markdown file in an existing forest folder. Drawbridge saves the section there and proposes a relative link in its place. Accept the proposal to replace the section with that link, or discard it to keep the section in the original file.

## DeepSeek setup and data flow

The default **Local mock** supplies synthetic answers in the app. For hosted answers, open **Settings**, select **Chat model**, and choose **DeepSeek** as the provider. Select **DeepSeek Flash** or **DeepSeek V4 Pro**, enter your API key, and choose **Save model**. Windows encryption protects the saved key in your Windows profile. Use **Clear API key** beside the key field to remove it. Select **Local mock** as the provider and save to return to local answers. [Electron credential storage](https://www.electronjs.org/docs/latest/api/safe-storage)

In **Views**, open **Provider Store** to upload, find, inspect, or delete a file in your DeepSeek account. Choose **DeepSeek account** to see the balance and available models. With DeepSeek Flash selected, use **Attach model file** in the composer to reference an uploaded file. The saved message keeps its filename and file ID. Reusing the attachment requires a DeepSeek account that can still access it.

Open **Provider tools** to switch between OCR, Audio transcription, Text to speech, and Web research. The pages retain your inputs and results while the window is open. OCR and transcription results can be saved as Markdown in the current forest. The Web research page keeps saved searches and fetched pages.

Under **Forest Nodes**, choose **PDF**, **Markdown**, **Conversation**, or **Image**. Use **Tools** to enable the tools allowed for that type. A conversation draws its default source context from its immediate parent. In PDF **Source Context**, save **All pages** or the number of pages before and after the focus. Markdown uses the whole document, with the selected passage marked when available. In Conversation **Source Context**, choose **Current bubble** for the selected parent message or **Chat history** for the immediate parent's conversation through the anchor. Image context uses the selected crop. A tool's information icon opens its schema.

For a specific PDF, open **PDF source context** in its reader toolbar. Set the first and last pages to use for all conversations directly attached to that PDF. The range follows the PDF when it moves. Choose **Use forest defaults** to restore the forest's PDF settings for that document.

For a saved conversation, open **Conversation source context** in its header. Choose **Current bubble** or **Chat history** for branches that start from that conversation. Choose **Use forest defaults** to let those branches follow the forest's default. Each nested branch uses its own immediate parent's setting.

Research requests to DeepSeek include the available local context. DeepSeek can request additional permitted source ranges and decides when to search the web if the tool is enabled. Select a citation to jump to the saved passage or open the original website. A citation with multiple evidence items opens a movable, resizable table. Hover over a web citation to see its URL. Expand **Activity** to see searches and opened pages. Flash can use a selected image crop for research and return image-search matches. Choose **Open image** beside a match to open the recorded image address. Markdown task requests send the active document and your edit instruction. [DeepSeek Web Tools](https://api-docs.deepseek.com/guides/web_tools/)

Open **Provider traffic** from **Views** or **Debug** to see provider interactions, including failed and canceled requests. Search by Drawbridge request ID or filter by Provider, Model, feature, status, initiator, or time. Each request opens in its own dockable details window. Use **View raw request** on a question or **View raw response** on a reply to inspect the saved request from a Conversation.

Forest traffic travels with the Forest in `.meta/provider-traffic`. The application keeps separate history for requests started from Home. Each record identifies its history, and the matching **Clear** action removes its saved records and captured payloads. Credentials are excluded from traffic records. Available files and audio can be downloaded from their request details.

Use **Raw JSON** and **Structured JSON** to switch between the original payload and the tree. Select a string to open the text viewer. **Pretty text** renders Markdown and opens embedded JSON on click. **Raw text** shows the exact string. **Copy JSON source** copies the complete payload. **Web tool** identifies a web-enabled round. **Citation resolution** identifies a follow-up used to locate ambiguous citations. For Chromium diagnostics, use **Debug → Inspect element** or press **F11** in the window you want to inspect.

## Recover work

After an interrupted request, reopen its chat and choose **Retry**. If a source becomes unavailable, restore the original file or locate a unique moved copy in the forest. Drawbridge retains saved excerpts for missing or ambiguous sources. If an external editor changes a Markdown file during editing, Drawbridge keeps the external version and saves a sibling file with `.recovered-` in its name. Review both copies before merging your changes.

## Source layout

| Folder | Responsibility |
| --- | --- |
| `src/host/` | Electron startup, preload, IPC, and model settings |
| `src/research/` | Conversation jobs, prompt builders, source context, citations, discovery, and web search |
| `src/providers/` | DeepSeek transport and local mock |
| `src/renderer/` | Workbench, assistant-ui chat, PDF reader, Markdown editor, and settings |
| `src/shared/` | IPC and portable record contracts |
| `src/store/` | Forest files and saved conversations |

Edit the model instructions in [src/research/prompts](src/research/prompts). Conversation jobs assemble questions, branch history, and evidence. The provider formats and sends the model request. The forest's `.meta/conversation/` directory holds saved turns and their captured requests and responses.

## Build and verify from source

In the source checkout, use Bun 1.3.14 on Windows x64 and run these commands from `desktop`. The first use of Electron downloads the version pinned in the lockfile.

```powershell
bun install --frozen-lockfile
bun run start
```

To try changes with a disposable profile, set a scratch Windows profile directory. You can also copy `fixtures/portable-forest` to a fresh directory for use with **Open forest**.

```powershell
$drawbridgeProfile = Join-Path $env:TEMP ("drawbridge-review-" + [guid]::NewGuid())
bun run start --user-data-dir="$drawbridgeProfile"
```

Build a fresh portable directory with `bun run package:windows`. Add `--zip` to generate a ZIP with fixed entry timestamps and ordering. To reproduce the release archive, use the same source, locked dependencies, Bun version and Windows PowerShell compression tooling. The command prints the paths to the executable and archive under `release/`.

```powershell
bun run check
bun test
bun run smoke
bun run smoke:reader
bun run smoke:discovery
bun scripts/research-smoke.mjs
bun scripts/research-tools-smoke.mjs
bun scripts/window-tabs-smoke.mjs
bun scripts/window-tabs-smoke.mjs --tab-overflow
bun scripts/raw-text-smoke.mjs
bun run package:windows --zip
bun run smoke:release 'C:\path\to\Drawbridge.exe'
```

Add `--export-forest` to the packaged smoke command to retain its populated public-fixture forest under `release/` for the second-machine check.

The smoke test launches native Electron with a temporary profile and loopback debugging. It uses Chromium's forced device scale for the 1.5 DPR run. In a managed Windows AppContainer session, run the native smoke test from an ordinary PowerShell session if the Electron renderer cannot access the runtime directory.

[Task ledger](../workflow/work/TASKS.md) · [Portable data contracts](src/shared/README.md) · [Windows fixtures and DPI matrix](fixtures/windows/README.md)
