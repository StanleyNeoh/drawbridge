# 11-Packaged workbench verification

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
| `QA-11-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-11-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-11-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 11 · Packaged workbench verification

- [x] **QA-11-01 · Conversation status.** Converting a newly submitted chat into a saved conversation announces “Conversation started”. An intentional close announces the chat title and closure. Independently retested through Electron MCP.
- [x] **QA-11-02 · Example paper.** The optional example now opens the original reading guide *Returning to a source*. Its filename, opening page and footer were inspected on a fresh profile. The synthetic two-column PDF remains available for regression testing.

- [x] **QA-11-03 · Discovery icons.** Search, Library and Mind map now have distinct line icons. The reviewer inspected both themes and opened each view on the final package.

[Corrected workbench beta review](../../review/iterations/11-workbench-beta.md) scored **8.5/10** overall (UI/UX 8.4, functionality 8.6, code quality 8.5). All nine user findings and all three reviewer follow-ups passed. **59 of 63** checklist items have acceptance evidence. Four Windows release checks remain open below.

The final Windows archive is [Drawbridge-xqg6WR.zip](../../../desktop/release/Drawbridge-xqg6WR.zip), SHA-256 `56E3F63BBB4A1A3C3FD6A0D206270A6F07DEC0E82BD485B634EBABC425570DEC`. All 134 archived files matched the packaged directory after extraction. The extracted app passed the public-paper research loop, cheatsheet, selective edits, copied-forest links, concurrent-writer protection and interruption/retry checks. The same extraction also passed the first-launch, Markdown, chat and PDF-reader suites, including restored split height and exact branch jumps. The archive excludes credential files and runtime logs. [Release test](../../../desktop/scripts/release-smoke.mjs)

| Open task | Evidence on this installation | Acceptance still needed |
| --- | --- | --- |
| DB-050 | Light/dark, native keyboard and mouse, 800 × 600 chat, 150% emulated scale, split resizing and graph navigation | Physical display matrix, Narrator and Windows contrast themes |
| DB-052 | A populated forest was copied and reopened at a different path with a fresh profile | Repeat the move and verify saved data on a second Windows machine |
| DB-053 | Standalone ZIP launched from clean extraction and passed the release workflow | Install and launch on a clean Windows installation |
| DB-054 | Packaged research loop, two live Flash requests, independent review and archive verification | Release sign-off depends on DB-050, DB-052 and DB-053 |

## New TODOs from latest review

- None recorded for this iteration.
