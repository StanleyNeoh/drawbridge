# Drawbridge

Drawbridge is a desktop VS Code extension for asking questions about passages in local PDFs. This first increment uses a deterministic answer simulator. The PDF, selected excerpt, question and answer stay on the machine.

## Run the development build

1. Open this repository in desktop VS Code. The initial Windows pilot target is Windows 11 x64. The development manifest targets VS Code 1.148.0 or later and the pinned PDF.js package requires Node.js 22.13 or later for development.
2. Run `npm ci --omit=optional` in the repository root. Press **F5** and choose **Drawbridge with sample project**. The new window opens a project containing a three-page PDF.
3. In Explorer, open **papers → Mixed pages.pdf**. Select a passage on page 1 and choose **Ask about selection**. Type a question in the adjacent chat tab and choose **Send question**. Page 2 contains a scanned plate and page 3 has two text columns.
4. Continue reading or close the chat. Open the question from **Drawbridge Conversations** in Explorer and choose **Jump to passage** or the answer’s page citation. A follow-up stays in that conversation. **Drawbridge: New Conversation** opens an empty composer.

Use **Drawbridge: Open Project Folder** to read your own local folder. A saved editor association can be changed with **Reopen Editor With… → Drawbridge PDF**. A remote, virtual, multi-root or network-share workspace receives a message explaining the local-folder requirement.

## Saved work

The first accepted question creates `.drawbridge/project.json` under the selected project. It contains the portable conversation, attempt and answer IDs, the PDF’s project-relative path and SHA-256 digest, and the page, exact quote, offsets and surrounding text for each passage. Copy the whole closed project folder to carry its conversations with the PDFs. A replaced or missing PDF leaves the saved question, answer and quote readable.

One window owns project writes. A second window can read a snapshot. Close the writer and reload the other window to take ownership. Closing a chat tab lets the answer continue. Closing the extension host leaves its pending attempt recoverable as **Interrupted** with **Retry**. Explicit cancellation records **Cancelled**. Adjust `drawbridge.simulatedAnswerDelayMs` in Settings to exercise these transitions.

## Verify the increment

```sh
npm run check
npm test
```

The browser smoke test also requires an installed Chrome or Edge executable. Its optional second argument is a local public PDF to render page by page.

```powershell
npm run test:browser -- "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
```

The Windows workbench checklist records the remaining platform checks. The delivery backlog tracks answer branching, the Secondary Side Bar trial, evidence retrieval and provider integration. [Verification fixtures](test/README.md) · [Product requirements](research/product/README.md) · [Delivery backlog](research/product/TODO.md)
