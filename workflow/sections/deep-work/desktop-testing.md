# Desktop testing

1. Launch the exact reviewed build with a fresh profile and a disposable fixture copy. Use the relevant [desktop verification commands](../../../desktop/README.md#build-and-verify-from-source).
2. Use desktop automation for native dialogs, window chrome, prompts, and focus across windows. Use [Playwright MCP](mcp-setup.md) if renderer automation is needed. Confirm the tool can inspect the app and refresh snapshots after major changes.
3. Record the build, tool, fixture, checks, evidence, and coverage limits. If a tool fails, try an equivalent check and record any remaining gap. Close the disposable app when finished.
