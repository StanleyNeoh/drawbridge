# Review · Forest relationship index and migration publication

- Status — Finalized
- Date and reviewer — 4 December 2026. Independent reviewer.
- Revision or build — Frozen source at `desktop/release/.review-2026-12-04-storage-protocol-media`. The 237-file `SOURCE-SHA256.txt` manifest has SHA-256 `DD39C58ED53618D43B7119B69784F0F05D161461CFC6B80AF5020590AE8EE045`.
- Authorized scope and task IDs — T-079 and T-080 from the [forest storage tasks](../../work/TASKS.md#forest-storage-restructure). Recheck the [first review's findings](2026-12-04-forest-provider-recheck.md#findings).
- Environment, fixtures, and coverage limits — Windows 11 Home 26H2 x64, Bun 1.3.14, Electron 45.6.0. Fixtures and disposable forest copies.

## Checks

- Combined frozen input passed `bun run check`, `bun run build`, and `bun test --timeout 30000` with 90 tests passing. The same suite caught an anchor relocation regression in an intermediate candidate. The latest frozen input includes the fix and both original relocation tests passed.
- The relationship test assigns a Markdown parent and text anchor to both a PDF and an image, damages the generated index, reopens the forest, and checks both rebuilt child summaries and the root list. The migration test faults the link-index write and checks the version on disk, the byte-exact backup, and repeated opening without duplicate children. [Frozen store tests](../../../desktop/release/.review-2026-12-04-storage-protocol-media/src/store/forest-store.test.ts)
- The independent reviewer matched the manifest digest and all 237 listed source hashes. `bun run check` and 32 focused store and discovery tests passed, including the new relationship and migration regressions and existing relocation, anchor, and copy coverage.
- An independent 1100 × 700 native Electron run seeded a PDF, ordinary Markdown document, and image with the same Markdown parent and passage anchor. It corrupted the links index and reopened through the normal app entry point. Each child appeared once beneath the parent in Explorer and jumped to the selected passage. After the source moved, all three IDs and updated anchors survived reopening, and the Mind map contained all three edges. The direct store and graph checks agreed. [Native fixture](../../../desktop/release/.review-2026-12-04-storage-protocol-media/.native-independent-temp/linked-files-native.mjs) · [Store fixture](../../../desktop/release/.review-2026-12-04-storage-protocol-media/.native-independent-temp/all-links-supplemental.ts)
- The reviewer repeated the original fault injection on a legacy note metadata write. The manifest still read as version 1 and the original note bytes remained available. Reopening completed the upgrade and yielded the note exactly once. The focused test independently confirmed the same version rule at failure during link-index publication. [Migration fault fixture](../../../desktop/release/.review-2026-12-04-storage-protocol-media/.native-independent-temp/store-supplemental.ts)

## Verdicts

| Task ID | Verdict | Criteria, results, and evidence or next action |
| --- | --- | --- |
| T-079 | Verified | The store rebuilt path and relationship indexes from authoritative records after damage. The independent native fixture verified matching Explorer nesting, source jumps, and Mind map edges for PDF, Markdown, and image children, plus relocation by stable ID. Existing conversation and branch-anchor regressions passed. |
| T-080 | Verified | The normal store entry point preserved conversation and note identities, region screenshots, and anchor data during migration. Both interrupted migration tests retained version 1 before publication, and reopening finished without duplicate records. The fixture round trip preserved links across a forest copy. |

## Findings

- Both findings from the prior review were reproduced on the previous input and cleared on this frozen input. No further findings for this scope.
