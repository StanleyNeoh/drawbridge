# 14-Conversations and saved passages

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
| `QA-14-01` | See source notes | reviewed | See preserved scope, acceptance notes, and report links below. |

## Changes completed

- See preserved implementation notes below.

## Verification evidence

### Historical notes: Iteration 14 · Conversations and saved passages

The updated workbench nests source and anchored conversations, notes and highlights in Explorer. Packaged native checks covered passage and item deletion, previewing affected descendants, canceling, preserving a sibling, deleting a standalone chat and reopening the forest. Enter sends a single message and Shift+Enter keeps a line break. Markdown, code and inline/display math render in the answer; a branch across formatted words returns to the same selection after restart. Chat, PDF and Markdown saved passages expose hover previews. Clicking away clears the transient selection. The new research scope and chat details controls were exercised beside a PDF at a 303-pixel pane width.

The lead verified the default key-only settings flow and both authorized public-paper messages through the hosted Flash model, including the persisted model after restart and an exact citation return. The whole-source retrieval regression verifies readable line boundaries alongside the original citation offsets. [Archived provider evaluation](../../review/iterations/INDEX.md#historical-provider-evidence), **Retest of the user's key setup** · [Chat regression](../../../desktop/scripts/chat-smoke.mjs) · [Reader regression](../../../desktop/scripts/research-loop-smoke.mjs) · [Evidence tests](../../../desktop/src/evidence/research.test.ts)

The Windows x64 archive is `desktop/release/Drawbridge-jfeneL.zip` (SHA-256 `D6796D46E1AB1B129E18663FA23EB3000A70553B51C914A8C0539FD76FFA905A`). All 134 extracted files matched the packaged directory. The four outstanding release checks remain DB-050, DB-052, DB-053 and DB-054, with their environment requirements in the iteration 11 table.

- [x] **QA-14-01 · Accessible Explorer conversation descriptions.** Expose the source, anchored or standalone type, plus bookmark and unread status, to assistive technology. Keep the conversation title as its accessible name. Verify a bookmarked anchored conversation on the corrected package.

The [independent post-change beta review](../../review/iterations/14-conversations-and-passages.md) scored UI/UX 8.7, functionality 8.7 and code quality 8.4, for **8.6/10 overall**. The reviewer verified the corrected Chromium accessibility descriptions in jfeneL. All nine user-review items and both newly reported independent findings are closed. **70 of 74** checklist items are complete. The TypeScript check and all 26 unit and integration tests passed.

## New TODOs from latest review

- None recorded for this iteration.
