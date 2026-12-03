# 15-User review

## Status

- Date updated: 2026-12-03
- Implementation owner: See preserved notes
- Status: reviewed
- Build or revision: See preserved notes
- Related wave: See task IDs below

## Tasks in this iteration

| Task ID | Owner | Status | Acceptance criteria / work scope |
| --- | --- | --- | --- |
| `QA-15-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-02` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-03` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-04` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-05` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-06` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-07` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-08` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |
| `QA-15-09` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 15 user review

The [user review](../../review/iterations/15-user-selection-and-chat.md) defines these acceptance checks.

- [x] **QA-15-01 · Stable selection actions.** Select content at narrow widths, then invoke the pointer or keyboard context menu. Verify an input and Add note / Explain this actions without moving the document, chat or selection.
- [x] **QA-15-02 · Save and explain a passage.** Save an empty note as a highlight, save a typed note, and submit a typed first question to a new conversation anchored to the selection.
- [x] **QA-15-03 · PDF standard fonts.** Send a question about a PDF and verify that the shipped renderer and host resolve their font data without the reported warning.
- [x] **QA-15-04 · Formatted mock replies and math.** Read actual local mock answers with Markdown structure and typeset inline and display equations. Verify that selecting rendered content still supports branching.
- [x] **QA-15-05 · Compact workbench and map.** Remove the Resize and Library toolbar icons and the redundant list of buttons below the mind map. Preserve graph navigation and keyboard access.
- [x] **QA-15-06 · Branch context and visible prompt.** Inspect a nested conversation and Explain request for the exact selected passage, latest user prompt and ordered history along its root-to-branch path. Exclude siblings and later ancestor turns.
- [x] **QA-15-07 · Inspect the request body.** From a submitted turn open its request payload, distinguish hosted and mock requests, and verify credential-free inspection after restart.
- [x] **QA-15-08 · Rename conversations.** Right-click a conversation, rename it, and verify its Explorer label, open tab, bookmark and children after restart. Check cancel and delete.
- [x] **QA-15-09 · Choose a forest from Home.** Launch to a folder chooser page, open a forest, return Home, resume it or choose a different folder. Verify the recent forest and saved work after restart.

## New TODOs from latest review

- None recorded for this iteration.
