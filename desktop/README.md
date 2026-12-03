# Drawbridge desktop

Drawbridge opens local research folders on Windows x64. A forest contains PDFs, ordinary Markdown files, and saved conversations. On first launch choose a research folder or open the example paper in its own persistent forest. Files opened from a forest use the real editor and save to disk. [Implementation backlog](../workflow/WORKFLOW.md#task-index)

## Start on Windows

Use Bun 1.3.14 or later. From this directory, run the following commands in PowerShell. The first launch downloads the pinned Electron runtime from its official release.

```powershell
bun install --frozen-lockfile
bun run start
```

Pass a scratch user-data directory to test layout changes in a disposable profile.

```powershell
$drawbridgeProfile = Join-Path $env:TEMP ("drawbridge-review-" + [guid]::NewGuid())
bun run start --user-data-dir="$drawbridgeProfile"
```

## Exercise the build

Choose **Open forest** (folder icon) and select a local folder containing Markdown files or PDFs. For a disposable review, copy `fixtures/portable-forest` to a new directory first. Ask a question beside a source or choose **New chat**. The deterministic mock runs locally. Questions and replies are saved under `.chats`. Copy the whole folder, including `.meta` and `.chats`, to move your research. Home lists the most recent forest. Choose it to resume, or use **Open forest** to select a folder. Click **Drawbridge** in the title bar to return Home. Window layouts are stored in your Windows profile.

To produce a standalone Windows review build, run `bun run package:windows`. Copy the entire generated directory and launch `Drawbridge.exe`. The recipient needs no Bun installation.

Open **Appearance settings** (the gear in the top bar) to choose **Light** or **Dark**. The desktop profile remembers your choice on restart. Press **Escape** to return to the workspace.

Drag tabs to split or rearrange the workbench. With a tab active, **Ctrl+Alt+Right** docks it to the right and **Ctrl+Alt+Down** docks it below. Drag a divider or press **Alt+Shift+Arrow** to resize the active group.

Expand a document in Explorer to see its notes, highlights and conversations. **source** marks a conversation about the whole document. **anchored** marks a conversation linked to a passage. Standalone chats appear at the root. Hover over a saved passage to preview its contents. Right-click a conversation in Explorer to rename it or preview its deletion.

Press **Enter** to send and **Shift+Enter** for a new line. Assistant replies display Markdown and math. You can branch from selected words in a formatted reply.

## Verification

### Research in a forest

Open a PDF, select a passage and right-click. Enter a note and choose **Add note**, or leave it blank to save a highlight. Type a question and choose **Explain this** to start an anchored conversation. On an image-only page, choose **Select region** and drag around the material you want to keep. Drawbridge saves that crop under `.meta/screenshots`. Select text in an answer to branch. Use the source or parent button to jump back. Enter `/rasterise Attention mechanisms as notes/attention.md` in an existing conversation to create a linked cheatsheet. Use **Search** and **Mind map** to explore relationships. In Search, choose **Organize library** to move or rename trees.

In Markdown Edit mode, select text, right-click it, and choose **Add task**. **Shift+F10** opens the same menu from the keyboard. With the local mock, a request such as `Replace "first phrase" with "replacement" and replace "second phrase" with "revision"` proposes two independently reviewable edits anywhere in the file. Each original phrase must occur once. Choose **Suggest** or press **Alt+/** to request a continuation. **Tab** accepts it and **Escape** dismisses it. **Preview** renders Markdown headings, inline formatting and math. In Preview, right-click a selection to save a note or ask about the passage. **Alt+Enter** follows a forest-relative Markdown link under the cursor.

### Providers and recovery

In the gear menu, entering a key selects **DeepSeek Flash** by default. You can choose **DeepSeek V4 Pro** before saving. The toolbar shows the active model after saving and restarting. Select **Local mock** and save to return to offline answers. Windows encrypts the key for the current user. Chat requests send branch history and permitted source excerpts, and Flash can receive a selected image. Edit requests send the active document. Inline suggestions send up to 800 preceding characters. Search scope and approval controls are in the chat. Web search currently queries English Wikipedia. The local mock reproduces the research workflow with synthetic answers. [DeepSeek chat API](https://api-docs.deepseek.com/) · [Image capabilities](https://api-docs.deepseek.com/guides/vision/)

Use **Request body** beside a new chat prompt to inspect the messages and evidence captured for that turn. Hosted requests omit authentication headers and replace image bytes with a marker. Local mock inputs are labeled separately. The forest retains these snapshots when you copy it.

After an interrupted request, reopen its chat and choose **Retry**. A unique PDF move preserves the source identity. Missing or ambiguous files retain their saved excerpts. If an external editor changes a Markdown file during editing, Drawbridge preserves the external version and saves the current local draft as a sibling file with `.recovered-` in its name. Review the two copies before merging your changes.

### Run checks

```powershell
bun run check
bun test
bun run smoke
bun run smoke:reader
bun run smoke:discovery
bun src/evidence/smoke.mjs
bun run package:windows
# Supply the executable path printed by the packaging command.
bun run smoke:release <path-to-Drawbridge.exe>
```

The smoke test launches native Electron with a temporary profile and loopback debugging. It uses Chromium's forced device scale for the 1.5 DPR run. In a managed Windows AppContainer session, run the native smoke test from an ordinary PowerShell session if the Electron renderer cannot access the runtime directory.

[Portable data contracts and round-trip tests](src/shared/README.md) · [Windows fixture audit and DPI matrix](fixtures/windows/README.md)
