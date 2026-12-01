# Drawbridge verification

## Fixtures

| Fixture | SHA-256 | What to check |
| --- | --- | --- |
| [Mixed pages.pdf](<fixtures/project/papers/Mixed pages.pdf>) | `021618cf3fed720b7a50dd7f5b5ff32fe6fce3a1e4ddc462ef797a41b0db1bf3` | Three physical pages. Page 1 is labelled “i” and repeats “The bridge opens at noon.” Select the second occurrence and the following west-bank line. Page 2 is an image of the word SCAN. Page 3 continues the survey in two columns. The page control uses physical page numbers. |
| [Attention Is All You Need, arXiv v7](https://arxiv.org/abs/1706.03762v7) | `bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697` | External 15-page real paper. Copy the PDF into the disposable project for the desktop checks. Record a different digest if the distributor rebuilds the file. |

The Node suite creates separate temporary projects for Unicode paths, locally copied PDFs, revisions, missing files, junction boundaries, invalid snapshots and abrupt writer termination. The browser suite copies the sample project into a fresh temporary folder for each run.

## Verification record · 2 December 2026

| Environment | Observed result |
| --- | --- |
| Local WSL2 x64, Node 22.16.0, npm 10.9.2, PDF.js 6.5.438 | Syntax checks and the Node regression suite passed. The second process opened a read-only snapshot while the writer was live. After forced termination, the next owner recovered the same question and retried it in place. |
| Headless Chrome 147.0.7727.50 with a simulated VS Code bridge | The production reader, composer and host restored the recorded two-line selection to within one CSS pixel of the second occurrence at 100% and 150%. The scan rendered while chat was running. Closing chat allowed completion. The citation reopened the PDF after host restart, a replacement produced the unavailable message, and all 15 pages of the public paper rendered. |
| Windows 11 Home 10.0.26300 x64, desktop VS Code 1.148.0, Electron 43.8.10, host Node 24.22.1 | A clean profile loaded the VSIX contents and opened the pinned public paper. At a 393 × 777 CSS-pixel reader viewport and 100% display scaling, the fixture selected a passage, kept reading while the simulator answered, branched from answer text and returned to both sources. A fresh launch reopened the child, synchronized a sidebar follow-up with its editor tab and displayed the source in two splits at independent zoom levels. [Native workbench fixture](native.cjs) |
| Two desktop VS Code 1.148.0 windows on the same Windows machine | Two disposable profiles opened the same project. The second window saw the running question, disabled editing and stayed read-only after the writer closed. Reopening the second window recovered the original question as **Interrupted**. The **Retry** action added one completed attempt. [Multi-window runner](run-native.cjs) |
| Windows x64, headless Edge 158.0.4370.45 with a simulated workbench bridge | All 15 pages of the pinned paper rendered. Tests covered repeated selections, grouped markers, source moves, keyboard-only branching, forced colors, hosted disclosure and missing-key retry. Windows OCR recognized the mixed fixture’s low-resolution “SCAN” as “SCHN” and restored the saved selection. [Keyboard fixture](keyboard-browser.cjs) · [OCR fixture](ocr-browser.cjs) |

The automated runs used the local simulator or mocked hosted responses. Second-machine portability, observed screen-reader use, participant layout trials and funded model and search checks remain open.

## Native Windows run

Use the launch configuration in the [development instructions](../README.md). Record the Windows build and architecture, VS Code and Electron versions from **Help → About**, clean or existing profile, viewport size, display scaling, fixture digest, and observed result for each row. The initial trial targets individual technical readers using one local folder on Windows 11 x64 with desktop VS Code 1.148.0.

| Check | Expected result |
| --- | --- |
| Open from Explorer | A nested PDF opens directly in Drawbridge. The project tree stays visible. The native folder command opens another local project in its own window. An unsupported workspace or out-of-project PDF explains how to open an eligible folder or file. |
| Passage and page coverage | The two-line west-bank selection appears exactly in the composer. While an answer runs, move to the scanned plate and then the two-column page. Only the plate shows the selection-unavailable message. |
| Focus and close | Close the chat tab during generation. Completion announces once and the PDF keeps focus. The Explorer conversation entry restores the answer. A normal follow-up appends to the same conversation. |
| Jump, split and reload | From another page, use the citation to highlight the second occurrence and its following line. Repeat at 75%, 100%, 150% and 200%, after dragging the chat tab, after splitting the reader at two zoom levels and after **Developer: Reload Window**. |
| Recovery and cancellation | With a longer simulated delay, submit and close the host. Reopen and inspect **Interrupted**, then retry twice quickly. The same question gains one new attempt. Repeat with **Cancel answer** and check **Cancelled**. Open a second window on the same project while an answer runs and verify that it has a read-only snapshot. |
| Copy and replacement | With the writer closed, copy the entire project to another path containing spaces and Unicode. Confirm the quote and jump. Replace the PDF with a different document, reopen the chat and confirm the unavailable message and original quote. Repeat the copy on a second Windows machine for the portability gate. |

Run the packaged checks with `bun run test:native drawbridge-0.1.0.vsix <local-public-paper.pdf>`. The runner uses disposable profiles and a temporary project. The table above also lists manual variations for the next Windows configuration.

## Keyboard and screen-reader fixture

Open **Mixed pages.pdf** with forced colors enabled. On page 1, Tab to **Choose page text…**, press Enter, and search for `The bridge opens at noon.`. Run **Find next** twice and check that the dialog announces the second of two occurrences. In **Selectable text**, use Shift and the arrow keys to adjust the selection. Activate **Use selection**, then **Ask about selection**. Enter a question and return to the PDF while the local simulator answers. Completion should leave focus in the reader and mark the conversation unread.

Open the conversation and activate **Choose answer excerpt…** on a completed answer. Select text, submit a branch question, and follow its parent link back to the selected words. With Narrator or the participant's usual screen reader, record whether dialog names, occurrence counts, the active provider and its disclosure, request-level search controls, errors, retry actions, and citation destinations are understandable. Record the assistive technology and version alongside any missed announcement or focus loss.

The Chromium keyboard fixture in [keyboard-browser.cjs](keyboard-browser.cjs) exercises tab order, repeated matches, range adjustment, branching, background completion, hosted disclosure, missing-key failure, and local retry. It also inspects accessibility-tree names and the forced-colors focus outline. Narrator speech output and participant feedback require a separate observed run.

## Evaluation corpus

The seven bundled PDFs can be checked offline with Bun and Poppler’s `pdftotext`. On Windows the verifier also recognizes Git for Windows’ bundled executable in its default installation directory. Otherwise put `pdftotext` on PATH or set `PDFTOTEXT` to its full path.

```powershell
bun run test/evaluation/verify.mjs
curl.exe -fL https://arxiv.org/pdf/1706.03762v7 -o "$env:TEMP\drawbridge-attention-v7.pdf"
bun run test/evaluation/verify.mjs --paper "$env:TEMP\drawbridge-attention-v7.pdf"
bun run test/evaluation/verify.mjs --case D04 --deny
node test/evaluation/retrieval.mjs --paper "$env:TEMP\drawbridge-attention-v7.pdf"
```

The full Windows verification matched eight PDF hashes and page counts, 70 exact gold spans, 60 question definitions and eight paired permission bundles. The six fictional field reports can be regenerated with `uv run --no-project test/evaluation/build.py`. The pinned generator fixes PDF timestamps and document IDs. Their eleven pages were rendered and inspected. The mixed fixture is tracked as binary so its PDF offsets and hash survive checkout on Windows. [Scoring protocol and contender selection](../research/product/evaluation.md)
