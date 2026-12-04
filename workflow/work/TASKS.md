# Task ledger

Use the [task guide](../sections/deep-work/task.md) for entries, state changes, and retention.

Next task ID — `T-032`

## Tasks

Verified tasks T-018–T-030 are recorded in the [workbench and hosted research review](../review/iterations/2026-12-04-workbench-and-hosted-research.md).

- **T-031 · Delete anchored conversations when deleting their PDF (pending review)**
  - **Acceptance** — The Explorer’s PDF deletion confirmation identifies the affected anchored conversations and their descendant branches. Confirming removes the PDF and those conversations from Explorer and persisted storage while preserving unrelated conversations. Canceling preserves the PDF and all conversations. Verify both paths with a PDF that has multiple anchored conversations and a nested branch, then reopen the forest to confirm the result.
  - **Evidence** — The focused Electron check covered the confirmation list, cancellation, removal, and reopening. Store tests covered stale confirmation, replacement at the same path, and interrupted deletion.
  - **Current review** — [PDF deletion and anchored conversations](../review/iterations/2026-12-04-pdf-deletion.md)
