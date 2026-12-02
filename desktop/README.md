# Drawbridge desktop

Drawbridge opens local research folders on Windows x64. A forest contains PDFs, ordinary Markdown files, and saved conversations. The **Markdown tasks** tab includes a sample document for trying the editing controls. Files opened from a forest use the real editor and save to disk. [Implementation backlog](../TODO.md)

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

Choose **Open forest** (folder icon) and select a local folder containing Markdown files or PDFs. For a disposable review, copy `fixtures/portable-forest` to a new directory first. Ask a question beside a source or choose **New chat**. The deterministic mock runs locally. Questions and replies are saved under `.chats`. Copy the whole folder, including `.meta` and `.chats`, to move your research. Drawbridge reopens the last forest and stores its window layout in your Windows profile.

To produce a standalone Windows review build, run `bun run package:windows`. Copy the entire generated directory and launch `Drawbridge.exe`. The recipient needs no Bun installation.

Open **Appearance settings** (the gear in the top bar) to choose **Light** or **Dark**. The desktop profile remembers your choice on restart. Press **Escape** to return to the workspace.

1. In **Markdown tasks**, choose **Split editor**. Select text in either pane and choose **Add task**, or press **Ctrl+Shift+Enter**. The selection appears in the task chat and focus moves to the request box. **Escape** collapses the chat and returns focus to the editor.
2. Send the sample request. Both editor panes remain readable while the document is locked. Find the suggestions under **Definition** and **Calibration**. Refine the request, accept one suggestion in either pane, and press **Ctrl+Z**. The other suggestion stays pending. Edit text covered by a pending suggestion, then refine to update it. Submit `/fail` to check failure recovery, or cancel a running request.
3. Open **Workbench**. Open the PDF, Markdown and chat tabs from **Explorer**. Drag a tab to another group and move a divider. The **Dock right** and **Dock below** controls also move the active tab. Reopen with the same profile to check the layout. In **Mind map**, open a file or conversation from the graph or the keyboard-accessible node list.

## Verification

### Research in a forest

Open a PDF in Explorer, select a passage, and choose **Ask about source** or **Add note**. On an image-only page, choose **Select region** and drag around the material you want to keep. Drawbridge saves that crop under `.meta/screenshots`. Select text in an answer to branch. Use the source or parent button to jump back. Enter `/rasterise Attention mechanisms as notes/attention.md` in an existing conversation to create a linked cheatsheet. **Library**, **Search**, and **Mind map** open saved relationships.

In a Markdown file, select text and choose **Add task**. With the local mock, a request such as `Replace "first phrase" with "replacement" and replace "second phrase" with "revision"` proposes two independently reviewable edits anywhere in the file. Each original phrase must occur once. Choose **Suggest** or press **Alt+/** to request a continuation. **Tab** accepts it and **Escape** dismisses it. **Preview** renders Markdown headings, inline formatting and math. **Alt+Enter** follows a forest-relative Markdown link under the cursor.

### Providers and recovery

In the gear menu, choose **DeepSeek Flash** or **DeepSeek V4 Pro**, enter your own API key, and save. Windows encrypts the key for the current user. Chat requests send branch history and permitted source excerpts, and Flash can receive a selected image. Edit requests send the active document. Inline suggestions send up to 800 preceding characters. Search scope and approval controls are in the chat. Web search currently queries English Wikipedia. The local mock reproduces the research workflow with synthetic answers. [DeepSeek chat API](https://api-docs.deepseek.com/) · [Image capabilities](https://api-docs.deepseek.com/guides/vision/)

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
