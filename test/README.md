# First-increment verification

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
| Native Windows Extension Development Host and a second computer | Pending. This WSL session returned an execution-format error when invoking a Windows executable. Native editor placement, focus, DPI, Windows writer coordination and cross-machine portability need observations on Windows. |

## Native Windows run

Use the launch configuration in the [development instructions](../README.md). Record the Windows build and architecture, VS Code and Electron versions from **Help → About**, clean or existing profile, viewport size, display scaling, fixture digest, and observed result for each row. The initial trial targets individual technical readers using one local folder on Windows 11 x64. The verified minimum VS Code version and other Windows configurations remain open under DB-001.

| Check | Expected result |
| --- | --- |
| Open from Explorer | A nested PDF opens directly in Drawbridge. The project tree stays visible. The native folder command opens another local project in its own window. An unsupported workspace or out-of-project PDF explains how to open an eligible folder or file. |
| Passage and page coverage | The two-line west-bank selection appears exactly in the composer. While an answer runs, move to the scanned plate and then the two-column page. Only the plate shows the selection-unavailable message. |
| Focus and close | Close the chat tab during generation. Completion announces once and the PDF keeps focus. The Explorer conversation entry restores the answer. A normal follow-up appends to the same conversation. |
| Jump, split and reload | From another page, use the citation to highlight the second occurrence and its following line. Repeat at 75%, 100%, 150% and 200%, after dragging the chat tab, after splitting the reader at two zoom levels and after **Developer: Reload Window**. |
| Recovery and cancellation | With a longer simulated delay, submit and close the host. Reopen and inspect **Interrupted**, then retry twice quickly. The same question gains one new attempt. Repeat with **Cancel answer** and check **Cancelled**. Open a second window on the same project while an answer runs and verify that it has a read-only snapshot. |
| Copy and replacement | With the writer closed, copy the entire project to another path containing spaces and Unicode. Confirm the quote and jump. Replace the PDF with a different document, reopen the chat and confirm the unavailable message and original quote. Repeat the copy on a second Windows machine for the portability gate. |

DB-021 also requires branching from a completed answer and returning to the selected answer text. That workflow, the second placement surface and native Windows results remain pending.
