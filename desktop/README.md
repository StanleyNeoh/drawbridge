# Drawbridge desktop prototypes

The first Windows build exercises Markdown tasks and the workbench with sample content and deterministic replies. Workbench layout data lives in the desktop profile. The Markdown editor keeps its sample document and task conversation in memory. [Electron host decision](../research/consultant/desktop-implementation/host-decision.md) · [Implementation backlog](../TODO.md)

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

1. In **Markdown tasks**, choose **Split editor**. Select text in either pane and choose **Add task**, or press **Ctrl+Shift+Enter**. The selection appears in the task chat and focus moves to the request box. **Escape** collapses the chat and returns focus to the editor.
2. Send the sample request. Both editor panes remain readable while the document is locked. Find the suggestions under **Definition** and **Calibration**. Refine the request, accept one suggestion in either pane, and press **Ctrl+Z**. The other suggestion stays pending. Edit text covered by a pending suggestion, then refine to update it. Submit `/fail` to check failure recovery, or cancel a running request.
3. Open **Workbench**. Open the PDF, Markdown and chat tabs from **Explorer**. Drag a tab to another group and move a divider. The **Dock right** and **Dock below** controls also move the active tab. Reopen with the same profile to check the layout. In **Mind map**, open a file or conversation from the graph or the keyboard-accessible node list.

## Verification

```powershell
bun run check
bun test
bun run smoke
```

The smoke test launches native Electron with a temporary profile and loopback debugging. It uses Chromium's forced device scale for the 1.5 DPR run. In a managed Windows AppContainer session, run the native smoke test from an ordinary PowerShell session if the Electron renderer cannot access the runtime directory.

[Portable data contracts and round-trip tests](src/shared/README.md) · [Windows fixture audit and DPI matrix](fixtures/windows/README.md)
