# 05-Portable forest foundation

## Status

- Date updated: 2026-12-03
- Implementation owner: See preserved notes
- Status: reviewed
- Build or revision: See preserved notes
- Related wave: See task IDs below

## Tasks in this iteration

| Task ID | Owner | Status | Acceptance criteria / work scope |
| --- | --- | --- | --- |
| `DB-010` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-011` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-012` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-013` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-014` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `DB-020` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-01-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-05-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 05 · Portable forest foundation

### Next increment · Forest foundation

Start `DB-010`, `DB-011`, and `DB-012` from the Wave 0 contracts and Electron decision. Include keyboard split resizing (`QA-01-02`) in `DB-010` and integrate the disposable forest build at `DB-013`. Keep the narrow PDF zoom check (`QA-01-03`) with `DB-020`.

The store, model jobs, and workbench workstreams own DB-011, DB-012, and DB-010 respectively. The lead integrates the trusted host, per-forest layout, folder picker, and restart flow for DB-013. Verify persisted questions and answers in a disposable forest, folder switching in both themes for DB-014, and keyboard split resizing for QA-01-02. Run the Windows smoke suite and an independent review before marking acceptance.

[Independent review](../../review/iterations/05-foundation.md) scored UI/UX 7.2, functionality 5.8, and code quality 7.5, for 6.8 overall. The packaged native test verified layout restore on both axes and cross-forest theme persistence. DB-010 awaits verification of QA-05-01.

## New TODOs from latest review

- None recorded for this iteration.
