# Draft task ledger

This proposed verification pass follows the [task guide](../sections/deep-work/task.md) and covers the [Drawbridge product acceptance criteria](../CONTEXT.md#acceptance). Draft IDs start at the [current ledger](TASKS.md)'s next ID. Reconcile them with the active ledger before moving any entries over.

Next task ID — `T-069`

## Tasks

- **T-065 · Verify the PDF research workflow (queued)**
  - **Acceptance** — In a Windows x64 build, open the public-paper fixture, save a note, ask about a selection, and return to the PDF while the answer runs. Branch from an answer, jump to the exact parent message and the original PDF passage, then repeat those jumps after reopening the forest. Use the scanned-page fixture to verify that the saved region and its highlight reopen at the correct bounds.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Prepare a scratch forest using the [Windows fixtures](../../desktop/fixtures/windows/README.md#selections).
- **T-066 · Verify the linked cheatsheet and Markdown edit workflow (queued)**
  - **Acceptance** — Use `/rasterise` to create a Markdown cheatsheet, follow its backlink to the source conversation, and ask a question from a selection in the cheatsheet. Start a Markdown task from a selection, refine two proposed changes in the task conversation, and accept one. Confirm that the accepted change persists after reopening and that the other change remains unapplied. Run `STALE-01` to verify that accepting a disjoint proposal and undoing it preserves a manual edit.
  - **Owner and dependencies** — Unassigned. Uses the verified source conversation from T-065.
  - **Next action** — Use the local mock for the independent proposal and stale-edit checks. [Fault fixtures](../../desktop/fixtures/windows/README.md#fault-cases)
- **T-067 · Verify saved relationships after copying a forest (queued)**
  - **Acceptance** — Copy the forest containing the note, conversation branch, and edited cheatsheet to a new path. Open the copy in a fresh Windows profile. Confirm that the edited file and note survive and that the PDF anchor, branch parent, and cheatsheet backlink resolve inside the copy. Run `MOVE-02` and `REPLACE-01` to verify that the app preserves the saved excerpt and reports ambiguous or unavailable sources.
  - **Owner and dependencies** — Unassigned. Uses the forest produced by T-065 and T-066.
  - **Next action** — Close Drawbridge and copy the entire forest, including hidden metadata and conversation directories. [Portability instructions](../../desktop/README.md#open-or-move-a-forest)
- **T-068 · Check workbench accessibility across the Windows display matrix (queued)**
  - **Acceptance** — Run the documented Windows display matrix. Verify keyboard access to Explorer, tabs, graph targets, and Markdown proposal controls at the narrow viewport. At 200% Windows scaling, verify Narrator announcements for running and failed jobs, visible focus, and access to controls across supported themes. Record actual Windows scaling, viewport, pane widths, and outcomes for each configuration, including any blocked checks.
  - **Owner and dependencies** — Unassigned. No task dependencies.
  - **Next action** — Compare existing evidence with the matrix and schedule the configurations that still need coverage. [Windows verification matrix](../../desktop/fixtures/windows/README.md#windows-verification-matrix)
