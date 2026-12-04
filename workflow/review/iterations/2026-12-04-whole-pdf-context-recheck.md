# Review · Whole PDF source context

- Status — Finalized
- Date and reviewer — 2026-12-04, independent Codex reviewer.
- Authorized scope — [T-050](../../work/TASKS.md), including finding F-01 from the [previous finalized review](2026-12-04-title-bars-and-research-controls.md).
- Revision or build — `f83bdd3999fdf9f892b9a2be66032027285ea903` with workspace changes. SHA-256 of `desktop/host-dist/forest-services.cjs` is `ce1a8e08d73761e8565ca7b49aba37701ef1ae3f07d4b3e167dc8052efce9479`, `desktop/dist/main.js` is `30dae32acb8616e19dfdd2a60fdd0d812464acf3cdb992e24431e664e603c6e1`, `desktop/dist/main.css` is `25fb5ebd9ba75f074665f4093fc15a8617cb8b443bc4c12678a16d94c5a00c59`, and the [source context test file](../../../desktop/src/research/context/source-context.test.ts) is `fda4eab9efa8a93acfe0af76e9dbd4722c72ae2ab5d33766bb28dc4e60040f59`.
- Environment — Windows x64 26H2 build 26300.10075, source build, Electron 45.6.0, Playwright Core, disposable forest fixtures, and a generated 26-page PDF with over 6,000 extractable characters on each page.

## Checks

- `bun run build`, `bun run check`, and `git diff --check` passed. `bun test` passed 55 tests across nine files.
- The [long PDF regression](../../../desktop/src/research/context/source-context.test.ts) reproduced the previous omission at page 24. The corrected request supplied all 26 pages, included text beyond the excerpt limit, and retained the exact focus marker on page 26 after reopening the forest.
- `bun scripts/launch.ts --reader-smoke --settings-pages` and `bun scripts/launch.ts --reader-smoke --root-context` passed on the correction build. They exercised persisted tool and source defaults, PDF page controls, conversation defaults, root overrides, Markdown context, and reopening.
- Independent review matched all four hashes and passed `git diff --check` and 19 focused source-context and conversation tests. The independent 26-page probe that reproduced F-01 sent pages 1 through 26 on the corrected host bundle. It included all 9,531 characters of the first page, including its known end marker, and reported no page-limit omissions.
- Coverage used extractable PDF text and deterministic providers. The mixed-scan check confirmed that pages without a text layer are reported as such.

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-050 | Verified | Forest Nodes combines the per-type tool choices and source defaults. Native checks confirmed the PDF defaults, disabled counts under All pages, whole-file Markdown scope, conversation history modes, and persistence after reopening. Request checks confirmed that the saved choices affect research jobs. All pages now sends full text from every extractable page and preserves the selected passage marker. |

## Findings

- F-01 resolved. Full text and focus markup reach the model request for the explicit All pages scope. The existing cap still applies to other scopes and tool expansions.

See the [review report guide](../../sections/deep-work/review-report.md) and [finding guide](../../sections/deep-work/finding.md).
