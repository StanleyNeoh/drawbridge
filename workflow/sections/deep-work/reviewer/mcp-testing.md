# Desktop review testing

Launch the exact review build with a fresh profile and a disposable copy of the fixture forest. Use desktop automation for native dialogs, window chrome, prompts, focus across windows, and screenshots. Use Playwright MCP when a check needs renderer automation. [Playwright MCP setup](mcp-setup.md)

Select the Drawbridge window and verify the tool can inspect it. Use snapshots, keyboard and pointer input, and screenshots to check the affected workflow. Refresh the snapshot after major state changes.

Run the relevant commands in the [desktop verification guide](../../../../desktop/README.md#build-and-verify-from-source). Record the build, tool, fixture, checks, evidence paths, and coverage limits. Close the disposable app when finished.

If a tool fails, use an equivalent desktop check or smoke test if available. Record any remaining evidence gap and apply the [verdict rules](update-completed-tasks.md).
