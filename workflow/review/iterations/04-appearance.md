# Iteration 04 · Appearance and compact controls

Reviewed independently by `appearance_qa` on 2 December 2026. The final working tree over `07170c6` produced SHA-256 `5389ab753dc0e2585625eb814f0919c881981a1f9badc3bb3ebf42576a54f1ca` for main.js and `165c25bd1b744cc69f556ffecbb16ba201734fe0414662b507ab95753b949fc9` for main.css. Native runs used Windows 11 26H2 x64, Electron 45.6.0 and Chromium 156.0.8078.114 at 100% Windows scale. The focused keyboard and color checks used an 800 × 600 CSS-pixel viewport and disposable profile. [Iteration 03](03-markdown-edit-integrity.md) · [Current reviewer guide](../../sections/deep-work/reviewer/reporting.md)

## Results

- Starting with Light, Enter opened Appearance settings, Tab focused the selector, choosing Dark changed the open workspace, and Escape returned focus to the gear. The same profile reopened in Dark and switched back to Light. The preference is stored in profile-local browser storage under the app origin. Testing a second forest awaits the folder picker in DB-010.
- A separate Playwright harness read the live Cytoscape styles before and after the switch. The open PDF node background changed from RGB (250, 234, 231) to (72, 51, 52), and edge labels changed from (32, 43, 57) to (226, 229, 235). The 800-pixel viewport had an 800-pixel document width in both modes.
- Enter activated the split-editor icon and its tooltip changed to **Close second view**. Explorer and both docking icons exposed meaningful names and tooltips and measured 28 × 26 CSS pixels. The CSS uses 24-pixel tree rows and 28-pixel tabs. Source inspection confirmed separate dark tokens for syntax, selection and inline changes, and the final source removed the extra Markdown task demo button from the file preview.
- The focused harness preceded that final button removal. I rebuilt and ran `bun run smoke` from `desktop` on the final tree. It passed theme switching and restart, exact Markdown text preservation through overlapping edits, acceptance and undo, PDF rendering, graph and docking navigation, forced 1.5 DPR layout restore, and malformed-layout recovery. The integration lead also verified type checking and four contract tests. [Native smoke suite](../../../desktop/scripts/smoke.mjs)

## Disposition

DB-014's prototype checks passed. Keep the cross-forest acceptance check open for DB-010. No new actionable findings. Keyboard split resizing and narrow PDF zoom carry forward as QA-01-02 and QA-01-03. Real elevated Windows scaling, Narrator and high contrast remain unverified. Durable local forests, the complete research loop, live provider and release workflows retain their previous pending disposition.

| Area | Prior | Current | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 6.5 | 7.0 | Compact named controls, keyboard focus return and live palette changes passed. Reader zoom, keyboard resizing and assistive technology coverage remain open. |
| Functionality | 4.5 | 5.0 | A working profile preference survives restart and applies across both fixture workspaces. Opening a second forest and the production research workflows remain pending. |
| Code quality | 7.0 | 7.0 | Shared colors, bounded preference values, a disconnected graph observer on disposal, and native regression coverage support this increment. Production storage and provider boundaries remain pending. |
| Overall | 6.0 | **6.3** | Arithmetic mean of 7.0, 5.0 and 7.0. |
