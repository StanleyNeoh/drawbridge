# 03-Markdown edit integrity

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
| `QA-01-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-04` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-02-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-02-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 03 · Markdown edit integrity

The integration lead owns the text editing and layout fallback fixes. The independent review compares the full document before and after native typing and checks that the layout fallback opens Explorer.

| Task | Expected workflow and acceptance evidence |
| --- | --- |
| `QA-02-01`, `QA-01-04` | Type inside and beside a pending proposal in each view. Compare both full documents with the expected text after typing, discard, and unrelated acceptance and undo. Verify the affected edit stays blocked and a refinement uses the changed document. |
| `QA-02-02` | Open a version 1 layout whose saved Explorer is closed and dock grid is invalid. Verify both default groups, an open Explorer, and a visible recovery message. |

## Review scores

| Iteration | Build and task IDs | Independent report | UI/UX | Functionality | Code quality | Overall | Follow-ups and blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 03 | Electron 45.6.0 over `16fa0a0`, `QA-02-01`, `QA-02-02`, `QA-01-04` | [Markdown edit integrity review](../../review/iterations/03-markdown-edit-integrity.md) | 6.5 | 4.5 | 7.0 | 6.0 | Closed all three assigned findings. `QA-01-02` and `QA-01-03` carry forward. Actual elevated Windows scaling remains in `DB-050`. |

## New TODOs from latest review

- None recorded for this iteration.
