# Review · Workbench panels and research foundations

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — `4835616c73a4285308a8ae48f038f0ab2d9c8d2b` plus the desktop source archive with SHA-256 `fe334a9c262488585dca4793a7cb11590868b45b0622fec200ba8a91bdaa1059`.
- Authorized scope — [T-034, T-035, T-036, and T-045](../../work/TASKS.md#tasks). T-033 will repeat the shared window checks with its text viewer once implemented.
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, disposable forests and profiles. Hosted requests used a synthetic response fixture.

## Checks

- `bun run check`, `bun run build`, and `bun test` passed. The 47 tests include effective PDF, Markdown, and conversation prompts, prompt retention on a hosted follow-up, disabled tool rejection, independent persisted tool preferences, and restricted PDF context. [Provider tests](../../../desktop/scripts/model.test.ts) · [Source context tests](../../../desktop/src/research/context/source-context.test.ts)
- `bun scripts/research-tools-smoke.mjs` passed for visual distinction and opening exact Markdown and web sources, plus moving, resizing, docking, and undocking the native citation panel with its rows intact. [Citation smoke](../../../desktop/scripts/research-tools-smoke.mjs)
- `bun scripts/chat-smoke.mjs` passed for native raw windows, resize and dock transitions with preserved request state, and full clipboard payload comparisons for requests and responses. The copy check simulates paste into a text field without replacing system clipboard contents. [Chat smoke](../../../desktop/scripts/chat-smoke.mjs)
- T-045 module registration and extension points are recorded with the [shared contracts](../../../desktop/src/shared/README.md#register-a-node-kind).
- Independent verification matched the source archive hash and both rebuilt bundles, passed type checking and all 47 Bun tests, and reran the native citation check successfully. Independent focused Raw Request and Raw Response runs passed at device pixel ratio 1, including move, resize, dock, detach, state retention, and simulated paste of complete JSON from collapsed trees.
- The independent full chat run timed out waiting for the formatted branch answer. The focused checks separately covered that script's required citation, panel, and copy behavior. The full workbench smoke completed its functional cases and failed its final renderer-console assertion with CSP diagnostics. See F-003.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-034 | Verified | Local and web citations appeared in the same answer. The web citation used an outbound arrow and accent styling, and opened the exact fixture URL. The local citation restored and highlighted the exact Markdown passage. |
| T-035 | Needs changes | Both raw inspectors and citation evidence use the same panel implementation, open in native windows, and preserved state through dock and detach at device pixel ratio 1. At device pixel ratio 1.5, a supported Windows verification scale, a detached Raw Response window failed to move. See F-001. Repeat the panel checks for the T-033 text viewer after it is implemented. |
| T-036 | Verified | Both Copy JSON source buttons produced the complete parsed payload from a collapsed tree. The independent request run used a long message field. The paste comparison used a disposable text field and the Electron system clipboard was untouched. |
| T-045 | Needs changes | The shared definitions, node-specific context, renderer openers, existing records, and research prompt checks passed. A disabled Markdown proposal tool still dispatched its prompt and schema. The new renderer schema import also raised an enforced CSP diagnostic, failing the workbench smoke. See F-002 and F-003. |

## Findings

- F-001 · Medium · T-035. At device pixel ratio 1.5, a drag intended to move the window by 35 pixels produced a screen coordinate delta of 35.000030517578125. The renderer forwarded a fractional bound and the host discarded it. Round pointer-derived move and resize bounds before IPC and rerun the native geometry checks at both scales. [Panel geometry](../../../desktop/src/renderer/workbench/workbench-panel.ts) · [Native window validation](../../../desktop/src/host/main.cjs)
- F-002 · Medium · T-045. The node definition accepts a disabled `propose_markdown_edits` preference, but the dedicated Markdown proposal path calls the provider regardless of that preference. Gate the call before dispatch and verify that disabling it suppresses the request and its tool instructions. [Proposal dispatch](../../../desktop/src/host/forest-ipc.cjs) · [Markdown edit prompt](../../../desktop/src/research/prompts/markdown-edit.ts)
- F-003 · Medium · T-045. The renderer loaded Zod schema definitions and attempted its dynamic evaluation capability check. A DevTools probe traced the enforced CSP event to this startup call. Preserve the existing CSP, disable the renderer's evaluation attempt, and rerun the full workbench smoke including its renderer-console assertion. [Renderer CSP](../../../desktop/src/renderer/index.html) · [Shared tool definitions](../../../desktop/src/shared/tools/index.ts)

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
