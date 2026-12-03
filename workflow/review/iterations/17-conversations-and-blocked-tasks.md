# Iteration 17 · Conversations and blocked tasks

## Review details

- Reviewed on 3 December 2026 by the independent reviewer for iteration 17. [Implementation record](../../work/iterations/17-conversations-and-blocked-tasks.md)
- Verified working-tree base `9fba2e134bd113d8386be19dda1a73a32ecdb870` and all five workflow file hashes in the handoff. Verified SHA-256 `B0823BDC1C76B2FE92FBDD71984256D8633A97DED27050EFB590679F51326AF4` for `desktop/release/Drawbridge-5xOUW9.zip` and SHA-256 `E44A7759DFCBA569C1545B6FF252B3A3529AD16BE8028169DF6B0EB83FE9CD61` for its extracted `Drawbridge.exe`.
- This mixed batch covers DB-078 and DB-079. I used the pinned Windows x64 extraction on Windows 11 Home, build 26300.10075, with disposable profiles and forests. The focused captures used an 800 × 600 viewport at device pixel ratio 1.
- From `desktop`, `bun scripts/chat-smoke.mjs .\release\Drawbridge-5xOUW9-extracted\Drawbridge.exe`, `bun run smoke:release .\release\Drawbridge-5xOUW9-extracted\Drawbridge.exe`, `bun run check`, and `bun test` passed. The tests used the local mock, local Flash response fixtures, a pinned public PDF, a synthetic scan, and a temporary Markdown file with two distinct phrases. [Chat smoke](../../../desktop/scripts/chat-smoke.mjs) · [Release smoke](../../../desktop/scripts/release-smoke.mjs) · [Windows fixtures](../../../desktop/fixtures/windows/README.md)
- The focused capture and edit check ran from `desktop` with `bun release/iteration-17-review/capture.mjs`. It saved `chat-light.png`, `chat-dark.png`, and `markdown-dark.png` in `desktop/release/iteration-17-review/screenshots`.
- Review limits include one Windows installation, fixture provider responses, and representative conversation lengths. DB-050, DB-052, DB-053, and DB-054 retain their release prerequisites in the blocked ledger. [Blocked tasks](../../work/SHELVED.md) · [Prior review](16-selection-and-context.md)

## UI/UX

### Pros

- **QA-17-01 · Research composer and transcript.** At 800 × 600, the question, formatted reply, scope controls, and focused follow-up input were visible in both themes. The smoke verified Enter to send, Shift+Enter for a line break, draft restoration after a rejected command, visible inline and display math, and keyboard access to branch deletion with focus on Cancel by default. The light and dark captures show the same readable layout and visible focus outlines. [Conversation UI](../../../desktop/src/workbench/conversation.tsx) · [Chat smoke](../../../desktop/scripts/chat-smoke.mjs)
- **QA-17-02 · Editing and refinement.** In the dark 800 × 600 capture, the selected text, request, Drawbridge reply, and focused refinement field were visible alongside two proposals. Ctrl+Enter sent the request, and accepting the first proposal left the second proposal available. [Markdown task UI](../../../desktop/src/markdown/task-thread.tsx)

### Cons

- None observed.

### Improvements

- None identified.

**Score** 9.0/10. The narrow captures and native keyboard runs show that both chat surfaces are readable and operable. The viewport and device coverage is limited to the review environment.

## Functionality

### Pros

- **QA-17-03 · Conversation persistence and passage navigation.** A newly started conversation reopened with its first two turns, accepted a follow-up, and rendered the local Flash fixture with headings, lists, and inline and display math. A selection spanning bold and italic text produced the exact passage in the inspected request body. Bookmark and rename state survived restart, the parent link restored the exact selection, and deleting the branch preserved its parent. [Chat smoke](../../../desktop/scripts/chat-smoke.mjs)
- **QA-17-04 · Research and Markdown task controls.** The packaged release smoke opened the public PDF, saved a note, asked from the source, branched from a reply, generated a linked cheatsheet, refined two edits, accepted one and undid it, and canceled a pending Markdown request. It also verified the copied forest’s exact note and search jumps, one byte-identical screenshot, forest permissions, and interruption and retry after restart. [Release smoke](../../../desktop/scripts/release-smoke.mjs)
- **QA-17-05 · Blocked and immediate tasks.** Each of the four blocked IDs appears once in `BLOCKED.md` under its original wave, with criteria and supporting evidence intact. The active list contains the two handed-off tasks. The gate walkthrough covered that arrangement, an empty active list with only blocked work, a cleared blocker returning as open, an awaiting entry, and failed integrated checks. Both guides describe the same work tree and handoff responsibilities. The immediate-request exception precedes ordinary intake and skips changes to all three task ledgers. All 101 local links and heading fragments across the eight reviewed workflow and handoff files resolved. [Workflow](../../instruction.md) · [Orchestrator guide](../../sections/deep-work/orchestrator/orchestrator.md) · [Work guide](../../sections/deep-work/worker/worker.md)

### Cons

- None observed.

### Improvements

- None identified.

**Score** 9.2/10. The runs covered the core research loop and representative rejection, cancellation, recovery, and workflow gate cases. Provider verification in this review used local fixtures.

## Code quality

### Pros

- **QA-17-06 · Runtime boundaries and request recovery.** Both chat surfaces mount the shared assistant-ui external store adapter. Research preserves the saved turn IDs and resolves passage offsets on the text nodes. The send guard prevents overlapping submissions and restores a rejected draft when the composer is empty. The Markdown controller uses a request identity check and abort signal to prevent canceled or superseded responses from applying. [Shared adapter](../../../desktop/src/workbench/assistant-thread.tsx) · [Conversation controller](../../../desktop/src/workbench/conversation.tsx) · [Markdown controller](../../../desktop/src/markdown/index.ts)
- **QA-17-07 · Repeatable verification.** TypeScript and all 27 tests passed. The extracted and current build's `dist/main.js` matched at SHA-256 `65A53E38C3A452A744475D7CD7CDEA4AB20B6A37AA42787E421183F34B7D3B35`. The chat and release fixtures cover saved passages, rejected drafts, formatted replies, and cancellation through the packaged application. [Implementation evidence](../../work/iterations/17-conversations-and-blocked-tasks.md#verification-evidence)

### Cons

- None observed.

### Improvements

- None identified.

**Score** 8.8/10. The shared adapter and stable message identities preserve the existing store and passage boundary, with reproducible coverage of the riskier paths. Long-conversation performance remains outside this run.

## Pending-review tasks

### Pros

- **DB-078 verified.** Both assistant-ui surfaces passed the pinned package's native and focused tests, including persisted formatted history, source and branch navigation, draft recovery, and selective Markdown editing. [QA-17-03 and QA-17-04](#functionality)
- **DB-079 verified.** The four blocked tasks moved with their evidence, the guides and gates agree, and the immediate request rule covers all task ledgers. An eligible active batch proceeds while release prerequisites remain recorded. [QA-17-05](#functionality)

### Cons

- None.

### Improvements

- None identified.

**Task verdicts** 2 verified, 0 unverified, and 0 needs changes out of 2 tasks.

**Score** 10/10. Both handed-off tasks met their acceptance criteria. [Pending-task scoring](../../sections/deep-work/reviewer/category-pendingtasks.md#scoring)

## Scope decisions and follow-up

- DB-050, DB-052, DB-053, and DB-054 remain in `BLOCKED.md` awaiting their recorded prerequisites. [Release acceptance](../../work/SHELVED.md)
- New actionable findings for this batch. None.

## Overall

- Four-category harmonic mean.
- Overall score is 9.228431024874615 before rounding and **9.2/10** displayed.
- The batch passes the numerical release threshold. Release sign-off requires the remaining evidence recorded in `BLOCKED.md`. [Stop conditions](../../sections/deep-work/reviewer/stop-conditions.md) · [Review threshold](../../sections/deep-work/reviewer/overall-scoring.md)

**Summary of findings**

- The packaged conversation and Markdown task workflows passed the scoped tests, including persistence, branch jumps, cancellation, and selective editing.
- The blocked-task ledger and immediate-request rule passed the consistency and batch gate checks.
- Archive both verified tasks. Release acceptance awaits the recorded prerequisites.
- Iteration 16 used a three-category arithmetic mean and a different scope. The two scores have different bases. [Iteration 16 scores](16-selection-and-context.md#recheck-on-drawbridge-lvwo62)
