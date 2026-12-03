# Set up and use MCP for testing

Use the available desktop automation tools for the Windows app, including native file dialogs, window chrome, OS prompts, and keyboard focus across windows. If the session has a desktop-control integration, open the disposable Drawbridge window with it and confirm the tool can read its state and capture screenshots. For Electron renderer checks, use Playwright MCP when the session needs browser automation and can connect to the review build.

## Register Playwright MCP in Codex

Use a supported Node.js installation with `npx`. Check `codex mcp list` first and reuse an existing compatible server. If the server is missing and the client permits local MCP configuration, register Microsoft's Playwright MCP server. Substitute the package version you intend to use for `<version>`. On Windows use `npx.cmd` to invoke the npm shim.

```powershell
codex mcp add drawbridge-playwright -- npx.cmd -y "@playwright/mcp@<version>" --cdp-endpoint http://127.0.0.1:9222
codex mcp list
```

Codex starts the server and `npx` fetches the package if needed. Start a new session if the current session does not expose the registered tools. In the Codex CLI, use `/mcp` to inspect session tools. If the client manages MCP centrally, use the approved configuration path and verify tool access in the reviewer session before relying on it. [Codex MCP configuration](https://developers.openai.com/codex/mcp) · [Microsoft Playwright MCP setup and options](https://github.com/microsoft/playwright-mcp)

## Connect to a disposable test run

1. Launch the exact review build with a fresh profile and a copy of the public fixture forest. For Playwright MCP, use a free loopback debugging port and set the server endpoint to match. For the packaged Windows build, use the following example after substituting its executable path.

   ```powershell
   $drawbridgeProfile = Join-Path $env:TEMP ("drawbridge-review-" + [guid]::NewGuid())
   Start-Process -FilePath 'C:\path\to\Drawbridge.exe' -ArgumentList @(
       "--user-data-dir=`"$drawbridgeProfile`"",
       '--remote-debugging-address=127.0.0.1',
       '--remote-debugging-port=9222'
   ) -WindowStyle Hidden
   Invoke-RestMethod 'http://127.0.0.1:9222/json/version'
   ```

2. Once Drawbridge has finished starting, confirm the endpoint responds and the MCP tool can enumerate the Electron renderer and read its accessibility snapshot. Select the Drawbridge window before interacting. Use snapshots to locate controls, keyboard and pointer actions to exercise the workflows, and screenshots to capture visual findings. Refresh the snapshot after major state changes.
3. Run the native checks and relevant build, test, and smoke commands in the [desktop verification guide](../../../../desktop/README.md#build-and-verify-from-source). Use the same reviewed build and representative fixtures. Record the tool and version, build, fixture, scenario, expected and observed behavior, and artifact paths in the review report.
4. Close the disposable test app when finished. If MCP setup, native automation, or the renderer connection fails, use the repository's smoke tests or an available desktop tool for equivalent checks. Record gaps and mark affected tasks **unverified** when required evidence is still missing.
