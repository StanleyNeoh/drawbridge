# 16-Selection, prompts and forest navigation

## Status

- Date updated: 2026-12-03
- Implementation owner: See preserved notes
- Status: reviewed
- Build or revision: See preserved notes
- Related wave: See task IDs below

## Tasks in this iteration

| Task ID | Owner | Status | Acceptance criteria / work scope |
| --- | --- | --- | --- |
| `DB-050` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-052` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-053` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-054` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-16-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-16-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-16-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 16 · Selection, prompts and forest navigation

- [x] **QA-16-01 · Visible words in Markdown Preview prompts.** The independent reviewer selected “north bed dried” across bold and plain text. Explain sent `north bed** dried`. Send the visible passage to the model, keep its original Markdown offsets for source return, and verify the prompt, request body and source link after restart.
- [x] **QA-16-02 · Revisit a saved passage in Markdown Preview.** Saving a note put it in Explorer, but its passage had no visible marker, hover preview or right-click action. Verify highlighting, note preview, context actions and persistence across formatted text after reopening the forest.
- [x] **QA-16-03 · Show controls for the active Markdown view.** Preview advertised an editor-only task shortcut and exposed Split editor and Suggest while the editors were hidden. Show the appropriate passage help in Preview and restore the editing actions in Edit.

The [iteration 15 checklist](iteration-15.md#iteration-15-user-review) records the nine changes from the user review. Native tests at 800 × 600 and 150% scale verified that a PDF selection and a blank note leave the toolbar in place. Right-clicking a passage in rendered Markdown saved a typed note and started a chat with the exact quote and typed question. The PDF evidence test monitored the host and renderer for missing font warnings while submitting a question and following its citation. [Workbench tests](../../../desktop/scripts/smoke.mjs) · [Reader tests](../../../desktop/scripts/research-loop-smoke.mjs) · [Evidence tests](../../../desktop/src/evidence/smoke.mjs)

The local mock displayed headings, lists and typeset inline and display math. The DeepSeek adapter was exercised with a local test transport. Its captured JSON matched the request inspector and survived restart. A bookmarked parent conversation was renamed with a child open, then reopened with its bookmark, branch link and saved request intact. The branch tests also checked that siblings and later ancestor messages were absent from the prompt. Home opened and switched forest folders, and the map supported keyboard navigation after the lower controls were removed. [Chat tests](../../../desktop/scripts/chat-smoke.mjs) · [Branch history tests](../../../desktop/src/jobs/forest-jobs.test.ts) · [Map tests](../../../desktop/src/discovery/smoke.mjs)

The [Windows x64 ZIP](../../../desktop/release/Drawbridge-LvwO62.zip) has SHA-256 `6F0C3D577AEA6345A829E8BA80E6B1818D0305E27CE8B41D340B777ECF9AB400`. All 211 extracted files matched the packaged directory. The extracted executable passed the workbench, reader, chat, evidence, discovery and release workflows. TypeScript and all 27 unit and integration tests passed. No billable provider requests were made in this iteration. [Release workflow](../../../desktop/scripts/release-smoke.mjs)

The [independent Electron MCP review](../../review/iterations/16-selection-and-context.md) scored the first candidate 7.8/10. On the corrected package the reviewer repeated the three Markdown Preview checks twice with fresh forests and a process restart. UI/UX scored 8.8, functionality 8.8 and code quality 8.5, for **8.7/10 overall**. All nine user-review items and three independent findings passed. **82 of 86 checklist items are complete.** DB-050 still needs physical Windows display and accessibility checks, DB-052 needs a second Windows machine, DB-053 needs a clean Windows installation, and DB-054 depends on those results.

## New TODOs from latest review

- None recorded for this iteration.
