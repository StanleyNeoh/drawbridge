# Playwright MCP setup

Reuse an existing compatible server. If the client allows local configuration and none is available, use a supported Node.js installation with `npx`. Choose a package version and an available loopback port. On Windows, use `npx.cmd`.

```powershell
codex mcp list
codex mcp add drawbridge-playwright -- npx.cmd -y "@playwright/mcp@<version>" --cdp-endpoint http://127.0.0.1:9222
```

Some clients manage servers centrally or require a new session to expose tools. In Codex CLI, use `/mcp` to inspect available tools. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Microsoft Playwright MCP](https://github.com/microsoft/playwright-mcp)

Launch the reviewed executable with a fresh profile on the same port. Substitute the executable path and port.

```powershell
$drawbridgeProfile = Join-Path $env:TEMP ("drawbridge-review-" + [guid]::NewGuid())
Start-Process -FilePath 'C:\path\to\Drawbridge.exe' -ArgumentList @(
    "--user-data-dir=`"$drawbridgeProfile`"",
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9222'
) -WindowStyle Hidden
Invoke-RestMethod 'http://127.0.0.1:9222/json/version'
```

Confirm the MCP tool can enumerate the Electron renderer and read its accessibility snapshot. Continue with [desktop review testing](mcp-testing.md).
