# 02-Recovery and accessibility

## Status

- Date updated: 2026-12-03
- Implementation owner: See preserved notes
- Status: reviewed
- Build or revision: See preserved notes
- Related wave: See task IDs below

## Tasks in this iteration

| Task ID | Owner | Status | Acceptance criteria / work scope |
| --- | --- | --- | --- |
| `QA-01-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-04` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-05` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-02-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-02-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 02 · Recovery and accessibility

The integration lead owns the changes to the first desktop build. An independent reviewer verifies the fixes and retests the Wave 0 workflows.

| Task | Expected workflow and acceptance evidence |
| --- | --- |
| `QA-01-01` | Launch with truncated layout JSON and observe the default layout with a recovery message. Change the layout and verify it restores on restart. |
| `QA-01-04` | Change text covered by a pending proposal and read the recovery instruction. Verify the overlapping proposal stays blocked, a separate proposal is still available, and refining uses the current text. |
| `QA-01-05` | Navigate to Mind map nodes with the keyboard and inspect the accessible relationship type and linked node names. Verify the same node activation still works. |

## Review scores

| Iteration | Build and task IDs | Independent report | UI/UX | Functionality | Code quality | Overall | Follow-ups and blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 02 | Electron 45.6.0 over `16fa0a0`, `QA-01-01`, `QA-01-04`, `QA-01-05` | [Recovery and accessibility review](../../review/iterations/02-recovery-and-accessibility.md) | 6.5 | 3.5 | 6.5 | 5.5 | Closed `QA-01-01` and `QA-01-05`. Open `QA-02-01` and `QA-02-02`. `QA-01-04` needs the text integrity fix. `QA-01-02` and `QA-01-03` carry forward. |

## New TODOs from latest review

- None recorded for this iteration.
