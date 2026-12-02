# Drawbridge Windows desktop host

Decision recorded on 2 December 2026 for `DB-005`. Use **Electron** for the Windows MVP, with **CodeMirror** for Markdown, **Dockview** for the workspace, **PDF.js** for PDFs, and **Cytoscape.js** for the Mind map. The integrated prototypes exercise the editor-margin task chat and movable workbench separately within one Electron app. [Launch and verification](../../../desktop/README.md) · [Independent review](../../review/iterations/01-windows-host-spikes.md)

## Interaction evidence

| Requirement | Observed result |
| --- | --- |
| Markdown selection and right-margin chat | Selecting text in the second editor and pressing **Ctrl+Shift+Enter** opened the chat with the exact excerpt. Focus moved to the composer and returned to the editor on collapse. Generation and refinement locked both views. |
| Individual edits and recovery | Two suggestions appeared in distinct sections. Accepting the first from the second view updated both editors. **Ctrl+Z** reverted it and left the calibration suggestion pending. Failure and cancellation restored editing and preserved proposals. |
| Workbench and graph | Explorer opened the sample PDF, Markdown and chat tabs. Clicking the Mind map opened the corresponding Markdown or branch chat. An actual sash drag resized the PDF group from 587 to 496 CSS pixels, and a pointer tab drag moved Markdown into the chat group. The workbench restored both kinds of changes on restart. |
| Windows scaling | The default layout stacked the reading and chat groups at 800 × 600 CSS pixels. The moved tab stayed in its group after restart at a 980 × 600 CSS viewport and forced 1.5× renderer scale. Actual elevated Windows display scaling and Narrator remain in `DB-050`. |

The VS Code reference already exercises PDF anchoring and state recovery. Its stable webviews support adjacent and draggable editor tabs. Drawbridge's margin chat and shared split editor state fit within a surface the standalone app owns. Keep the reference PDF anchoring and recovery tests for later integration. The three state and anchor tests passed on this Windows host. [VS Code prototype](../windows-extension/README.md) · [Custom Editor API](https://code.visualstudio.com/api/extension-guides/custom-editors) · [Webview movement and visibility](https://code.visualstudio.com/api/extension-guides/webview#visibility-and-moving)

## Dependency and distribution checks

- The lockfile pins Electron 45.6.0, CodeMirror 6 packages, Dockview 8.11.0 and Cytoscape.js 3.35.0 under MIT, with PDF.js 6.5.438 under Apache-2.0. The Windows Electron distribution includes its license and Chromium notices. [Desktop dependencies](../../../desktop/package.json) · [Electron release list](https://releases.electronjs.org/?channel=stable)
- The win-x64 build launched from a disposable unpacked `resources/app` distribution with its renderer bundle, worker, local fixture, main script, and preload. It opened Markdown and rendered the PDF from bundled assets. The renderer request log contained only local app URLs. The runtime and app occupied about 363 MiB unpacked. The installer, signing, notices for bundled dependencies, and clean-machine validation are tracked in `DB-053`. [Electron packaging](https://www.electronjs.org/docs/latest/tutorial/application-distribution)
- The renderer uses a sandboxed, isolated context and a narrow layout bridge. The Windows automation needed launch outside the Codex AppContainer because that container's ACL prevented Electron's renderer sandbox from opening its runtime directory. The native launch used Electron's sandbox. [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)

The production foundation can build Explorer and portable storage over the versioned contracts and replace the in-memory Markdown fixture with revision-checked document state. The first-page PDF preview, mock responses, and fixed forest establish the interaction evidence for this decision. [Portable contracts](../../../desktop/src/shared/README.md) · [Windows verification matrix](../../../desktop/fixtures/windows/README.md)
