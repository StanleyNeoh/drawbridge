# Review · Node tools and renderer policy recheck

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — Desktop source archive SHA-256 `c4cbb64266699c110768d3f924ce1ba074726af80a6fd595772a0c5a287b6389` based on `4835616c73a4285308a8ae48f038f0ab2d9c8d2b`.
- Authorized scope — [T-045](../../work/TASKS.md#tasks), resolving F-002 and F-003 from the [prior review](2026-12-04-panel-and-research-foundations.md).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, disposable forest and local mock.

## Checks

- Type checking, build, 47 automated tests, and whitespace checks passed. The [shared contracts](../../../desktop/src/shared/README.md#register-a-node-kind) document the registry and extension points.
- `bun scripts/launch.ts --reader-smoke --edit-tool-gate` verified the disabled Markdown proposal rejected before dispatch and that enabling it restored the proposal.
- `bun scripts/launch.ts --smoke` passed, including the renderer console assertion. Zod uses its interpreter in the renderer, with the same content security policy.
- Independent verification matched the archive and rebuilt bundle digests, passed the exact-build Markdown tool gate, and reran all 12 provider and source-context tests successfully. The same DevTools startup probe captured the former Chromium security diagnostic from the previous review build and captured zero security errors from this build.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-045 | Verified | The previous review checked the typed node registry, compatibility with existing records, prompt and follow-up composition, and independent tool preferences. The host now stops disabled Markdown proposals before provider dispatch and resumes proposals when enabled. Renderer startup kept the existing CSP and produced no security diagnostics. |

## Findings

- F-002 resolved. The Markdown proposal handler reads the forest preferences and checks the shared tool definition before dispatch. [Proposal dispatch](../../../desktop/src/host/forest-ipc.cjs)
- F-003 resolved. The browser entry point configures the schema interpreter before initializing renderer schemas. [Renderer schema configuration](../../../desktop/src/renderer/configure-zod.ts)
