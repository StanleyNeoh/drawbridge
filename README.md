# Drawbridge

Drawbridge is a desktop VS Code extension for asking questions about passages in local PDFs. New chats use a local answer simulator. Choose DeepSeek in the composer to get a streamed answer using your own API key.

## Install the Windows build

In desktop VS Code, run **Extensions: Install from VSIX…** and select `drawbridge-0.1.0.vsix`. Open a local folder containing your PDFs. The verified desktop configuration is Windows 11 x64 with VS Code 1.148.0. To build the VSIX from this repository, install the dependencies below and run `bun run package` with Node.js and its bundled npm CLI on `PATH`.

## Run the development build

1. Open this repository in desktop VS Code 1.148.0 or later. The initial Windows pilot target is Windows 11 x64.
2. Run `bun install --frozen-lockfile --omit=optional` in the repository root. Press **F5** and choose **Drawbridge with sample project**. The new window opens a project containing a three-page PDF.
3. In Explorer, open **papers → Mixed pages.pdf**. Select a passage on page 1 and choose **Ask about selection**. Type a question in the adjacent chat tab and choose **Send question**. Page 2 contains a scanned plate and page 3 has two text columns.
4. Continue reading or close the chat. Open the question from **Drawbridge Conversations** in Explorer and choose **Jump to passage** or the answer’s page citation. A follow-up stays in that conversation. **Drawbridge: New Conversation** opens an empty composer.

Use **Drawbridge: Open Project Folder** to read your own local folder. A saved editor association can be changed with **Reopen Editor With… → Drawbridge PDF**. A remote, virtual, multi-root or network-share workspace receives a message explaining the local-folder requirement.

## Read, branch, and find saved work

- **Read.** Bookmark a page or save a note on a text selection. Open a passage marker to revisit its questions. On a scanned page, Windows users with an installed OCR language can choose local recognition and compare the recognized text with the image.
- **Branch.** Select text in a completed answer and start a branch. It inherits the conversation through that answer. Follow-ups stay in the branch. Use its parent-answer action or the Explorer tree to return to the original selection.
- **Place chat.** Set `drawbridge.chatPlacement` to `sidebar` or `editor`. **Open Conversation in Side Bar** and **Open Conversation as Editor Tab** show the same saved thread. VS Code’s **View: Move View** command can move the sidebar view to the Panel.
- **Organize.** Use the conversation tree's context menu to rename, bookmark, copy a reference, or move a root into a saved chat folder. **Drawbridge: Search Conversations** searches saved text locally. Filter by resource, unavailable source or match type, then open a result to jump to its message.

## Ask DeepSeek

1. In the Command Palette, run **Drawbridge: Set DeepSeek API Key** and paste your key into the masked prompt. VS Code saves the key in its Secret Storage. You can create a key in the [DeepSeek dashboard](https://platform.deepseek.com/api_keys).
2. Open a conversation, choose **DeepSeek** as the answer provider, and select **Send to DeepSeek**. The request uses your DeepSeek account and the `deepseek-flash` model. [DeepSeek API guide](https://api-docs.deepseek.com/)

With DeepSeek selected, sending or retrying shares your question, the selected passage or answer quote, eligible conversation history, and the evidence authorized for that question. The default PDF context is the passage and its paragraph. You can limit it to the selection, or allow one model-requested expansion to the section or source PDF. The PDF file and its path stay local.

**Project Search Settings** and **Conversation Tree Search Settings** control other-PDF and web access. When web search is set to **Ask**, you can edit or decline the exact query before it goes to DeepSeek Search. Open **Evidence and usage** on an answer to see what was supplied, which pages lacked text, the query sent, and any token counts returned by the provider. A bracketed citation opens its recorded PDF span or web page.

You can cancel a running answer or retry a failed request from the chat. Choose **Local simulator** for an offline answer. To replace your key, run the set-key command again. To forget it, run **Drawbridge: Remove DeepSeek API Key**.

## Saved work

The first accepted question creates `.drawbridge/project.json` under the selected project. It contains the portable conversation, attempt and answer IDs, the PDF’s project-relative path and SHA-256 digest, and the page, exact quote, offsets and surrounding text for each passage. Copy the whole closed project folder to carry its conversations with the PDFs. A replaced or missing PDF leaves the saved question, answer and quote readable.

One window owns project writes. A second window can read a snapshot. Close the writer and reload the other window to take ownership. Closing a chat tab lets the answer continue. Closing the extension host leaves its pending attempt recoverable as **Interrupted** with **Retry**. Explicit cancellation records **Cancelled**. Adjust `drawbridge.simulatedAnswerDelayMs` in Settings to exercise these transitions.

Drawbridge uses the saved digest to reconnect a PDF moved inside the project when there is one matching file. Replacing the original path or leaving multiple possible matches keeps the saved excerpt readable with an unavailable-source message. Configure your API key independently on another computer.

## Verify the increment

Check the extension and webview syntax with Bun alone.

```sh
bun run check
```

On Windows, Bun runs the regression suite and browser smoke test with Node.js 22.13 or later from `PATH` or the runtime bundled with desktop VS Code. Set `VSCODE_EXECUTABLE_PATH` for a custom VS Code installation. Both suites use simulated DeepSeek responses and run without an API key.

```sh
bun run test
```

The browser smoke test also requires an installed Chrome or Edge executable. Its optional second argument is a local public PDF to render page by page.

```powershell
bun run test:browser "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
```

On Windows, `bun run test:native drawbridge-0.1.0.vsix` runs a clean-profile VS Code workflow and reopens the saved project. Pass a local public paper as the next argument to exercise it with that paper. The verification record covers the fixtures and observed platform results. [Verification fixtures](test/README.md) · [Model evaluation](research/product/evaluation.md) · [Delivery backlog](research/product/TODO.md)
