# Task

A task is a tracked change or check with a stable ID and testable acceptance criteria. Keep one entry in the [ledger](../../work/TASKS.md). Reuse the ID for the same unfinished work. For new work, take and advance the ledger's next ID.

## Ledger use and retention

- Scan titles and states when choosing work. Read details for the tasks and dependencies needed for the current action.
- At closeout, capture the outcome for the status update, then remove completed entries that live work no longer needs. Preserve the next task ID.
- For a completed prerequisite still needed by a live task, keep its ID, completed state, verified outcome, and relevant evidence links.

## States

| State | When to use it |
| --- | --- |
| `queued` | Record-only. Open it when implementation is authorized. |
| `open` | Implementation or verification work is authorized. Start when every task dependency is completed. |
| `pending review` | Implementation and acceptance checks passed. Use the [batch gate](review-batch.md#gate-and-handoff). |
| `blocked` | A required prerequisite is unavailable. Record it and what would clear it. Resume as `open` when it clears within the authorized scope. |
| `shelved` | The user set the task aside. On the user's request, restore it as `queued` if implementation is still deferred, `blocked` if a prerequisite is unavailable, or `open` otherwise. |
| `completed` | Apply a finalized **Verified** [verdict](review-report.md#verdicts). For any other finalized verdict, reopen the task or mark it blocked if a prerequisite is unavailable. |

Keep a dependent task open while its prerequisite can proceed. When setting a task aside, keep its criteria and evidence.

## Entry format

- **ID · title (state)**
  - **Acceptance** — Expected results and how to check them.
  - **Owner and dependencies** — Record when planned.
  - **Next action** — Include any blocker and what would clear it.
  - **Evidence** — Record checks, results, and relevant prior verdicts.
  - **Current review** — Link the batch report at handoff.

Use the ID, title, state, and acceptance criteria at intake. Add the other fields as they apply.
