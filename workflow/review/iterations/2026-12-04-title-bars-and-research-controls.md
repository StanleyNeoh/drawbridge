# Review · Title bars and research controls

- Status — Finalized
- Date and reviewer — 2026-12-04, independent Codex reviewer.
- Authorized scope — [T-047, T-048, T-049, T-050](../../work/TASKS.md). The [T-046 recheck](2026-12-04-tabbed-native-windows-recheck.md) verified the docking prerequisite.
- Revision or build — `f83bdd3999fdf9f892b9a2be66032027285ea903` with workspace changes. Review input hashes are below.
- Environment — Windows x64 26H2 build 26300.10075, Electron 45.6.0, Playwright Core, and fresh profiles. Native checks use disposable forests, including the Windows PDF fixtures. The narrow tests use a detached window set to 450 × 400 and a dock reduced to 110 pixels. Mock answers and a deterministic DeepSeek transport cover model interactions.

| Review input | SHA-256 |
| --- | --- |
| `desktop/dist/main.js` | `30dae32acb8616e19dfdd2a60fdd0d812464acf3cdb992e24431e664e603c6e1` |
| `desktop/dist/main.css` | `25fb5ebd9ba75f074665f4093fc15a8617cb8b443bc4c12678a16d94c5a00c59` |
| `desktop/dist/index.html` | `9e0f371441594aa19c8d331cc857108a2f718cd0b81a75e1e84116702732c613` |
| `desktop/dist/popout.html` | `ee4b303c57a8cc3f770e35db0ffe2ca7fc4d8f82b5a38957e2912cada73ca6b5` |
| `desktop/host-dist/forest-services.cjs` | `d8f550eb8aa0b8c7988f172d4c7ebda5dae3a081c47ab107f93b7ee624e62c75` |
| `desktop/src/host/main.cjs` | `97e8c4db8e2b097f4c2e242cf30da674ae225d299069a9d3b4cc778effc953b7` |
| `two-columns.pdf` | `0bcbf323cd1930411b9114d823a3c9794e33e8d2079ae736d37a8727b96b75c1` |
| `mixed-scan.pdf` | `c015ac048308fe46e9ef7ee8dcc20a901b5e4cb250c7eb946d4ad8296a914d02` |

## Checks

- `bun run build`, `bun run check`, and `git diff --check` passed. `bun test` passed 54 tests across nine files.
- [Raw viewer smoke](../../../desktop/scripts/raw-text-smoke.mjs) exercised captured requests and responses, structured and verbatim JSON, nested Markdown and JSON, original string values, native transitions, and the shared documentation schema.
- [Native window smoke](../../../desktop/scripts/window-tabs-smoke.mjs) passed at the default size and with `--tab-overflow`. It measured fullscreen restoration, retained tab selection across docking, selected offscreen tabs after scrolling, checked fixed controls and collapse in both layouts, and reopened a renamed and bookmarked conversation. It also verified the anchored jump and the lack of a jump control in a standalone conversation.
- [Conversation job tests](../../../desktop/src/research/conversation/forest-jobs.test.ts) passed the first-question fallback, model success and failure, a concurrent manual rename and bookmark, and reopening. [Model tests](../../../desktop/scripts/model.test.ts) confirmed the configured provider receives a standalone title request without source evidence.
- [Reader smoke](../../../desktop/scripts/research-loop-smoke.mjs) passed `--settings-pages`, `--root-context`, and `--collapse-panels`. It checked persisted per-node settings, the PDF switches, root overrides, Markdown source context, selected conversation history, compact controls at 110 pixels, and raw payload preservation through collapse.
- [Source context tests](../../../desktop/src/research/context/source-context.test.ts) and the conversation job tests confirmed the effective defaults and per-type tool permissions in the request after reopening.
- Independent review matched all eight hashes, passed `bun run check`, `git diff --check`, and 21 focused provider, conversation, and source-context tests. Independently reran `bun scripts/raw-text-smoke.mjs` and `bun scripts/window-tabs-smoke.mjs --tab-overflow` successfully on the exact build.
- A separate native probe held the model title response using a local test transport. Each first question appeared while its model request was pending. The first generated title replaced the first question. An inline rename and bookmark made during the second request survived the late model response and reopening.
- An independent probe used the exact host bundle and a synthetic 26-page PDF with a long first page. All pages reached the request configuration, but the request carried only pages 1–24 and excluded the end of the first page. See F-01.
- Coverage used the recorded Windows source build with offline fixtures and a deterministic provider. The documentation schema and raw inspectors were checked interactively. The assistant tool fallback was inspected at its shared viewer call sites.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-047 | Verified | The raw request and response windows and documentation schemas use the shared JSON viewer. Native checks toggled exact source and structured JSON, opened short and long string values, and navigated JSON → text → JSON → text → JSON and back. Direct raw text preserved verbatim content. The tool fallback delegates JSON arguments and results to the same viewer. |
| T-048 | Verified | The provider and native probes confirmed first-question labels, generated replacements, failure fallback, and manual rename precedence. The native smoke verified the label, source jump and bookmark order, source jump only for anchored conversations, and saved labels and bookmarks after reopening. |
| T-049 | Verified | The shared title bar supplies controls to Explorer, the tool panels, and the tabbed windows. Native checks transitioned between one and multiple tabs, verified the overflow fade, scrolled and selected offscreen tabs, and exercised fixed controls, collapse and redocking in both layouts. |
| T-050 | Needs changes | The Forest Nodes pages, disabled PDF count controls, conversation mode, Markdown scope, and persistence passed. All pages can omit page text and entire pages from the root request (F-01). |

## Findings

- F-01 (Medium) — With PDF All pages on, the [PDF reader](../../../desktop/src/research/nodes/pdf.ts) visits every page but uses excerpt extraction and omits the focus markup. The [context collector](../../../desktop/src/research/context/source-context.ts) also limits the initial request to 24 items. On a 26-page text PDF, pages 25 and 26 were skipped with `context limit reached`. The first page was reduced to 6,050 characters with line separators and lost its known ending. Use full-page text and preserve the focus marker for All pages. Apply the full-document setting to the initial root request and retain the existing limits for other modes and expansions. Rerun the long-PDF regression and the focused settings checks.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
