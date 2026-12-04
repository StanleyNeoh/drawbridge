# Review · Tool preferences and root context

- Status — Finalized
- Date and reviewer — 4 December 2026, independent Codex reviewer
- Revision — Desktop source archive SHA-256 `8999eb86d1f22af5c8612ff9c130e1afe5e937798bd7f5203d8008e8c1bf9ee9` based on `4835616c73a4285308a8ae48f038f0ab2d9c8d2b`.
- Authorized scope — [T-037 and T-039](../../work/TASKS.md#tasks).
- Environment — Windows 11 Home 26H2 build 26300.10075, Electron 45.6.0, Bun 1.3.14, distinct disposable forests and profiles.

## Checks

- `bun run check`, `bun run build`, `bun test` (49 tests), and difference whitespace checks passed.
- `bun scripts/launch.ts --reader-smoke --tool-settings` changed and restored independent settings across reopen, checked the tools included in subsequent Markdown, PDF, and conversation requests, and matched the visible hosted-tool schema to its shared tool definition. [Tool pages](../../../desktop/src/renderer/settings/tools.ts)
- `bun scripts/launch.ts --reader-smoke --root-context` passed inclusive PDF range validation and independence, the fixed whole-file Markdown setting, the selected conversation bubble in a real request, and persistence on reopen. The focused Markdown section still leads when a passage is selected. [Root settings](../../../desktop/src/renderer/settings/root-context.ts) · [Focused fixtures](../../../desktop/scripts/research-loop-smoke.mjs)
- The native fixtures reproduced Windows denying a chat-file replacement during overlapping reads. The store now retries that specific transient replacement error, checking paths and any revision condition again before publishing. Both native checks passed concurrently after the fix. [Atomic write](../../../desktop/src/store/files.ts)
- Independent verification matched the source archive hash and reran both focused native checks concurrently successfully. The tool pages and documentation derive from the same shared definitions as the request and argument schema. [Shared tool definitions](../../../desktop/src/shared/tools/index.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-037 | Verified | The three Settings pages list their supported tools. Changing Markdown web search excluded it only from Markdown requests and the selection survived relaunch. The tool information action opened a shared native panel with matching usage and schema. |
| T-039 | Verified | The two PDFs retained independent controls, the host rejected a range beyond the PDF length, and the request used the saved inclusive range. Markdown showed fixed whole-file scope and supplied the file. The selected chat bubble kept its role and focus in the branch request. Saved PDF and conversation scopes survived relaunch. |

See the [review report guide](../../sections/deep-work/review-report.md).
