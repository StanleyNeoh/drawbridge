# Deep work mode

Use the [task ledger](../work/TASKS.md). A request to implement or continue tracked work authorizes the requested scope. For a single action, stop after its result or handoff.

Apply [ledger retention](deep-work/task.md#ledger-use-and-retention) whenever an action closes out completed tasks, including a standalone review.

| Action | Result |
| --- | --- |
| Record a task for later | [Queue the task](deep-work/task.md). |
| Plan tasks | Create or reuse ledger entries and record dependencies and next actions. |
| Shelve or restore a task | Apply the [task state rules](deep-work/task.md#states). |
| Implement tasks | Create or open tasks in scope, assign eligible work, and implement it through the handoff. |
| Review tasks | Review the pending tasks in scope and apply the finalized verdicts. |
| Complete or continue tracked work | Resume the loop at the first applicable step. |

## Coordination loop

| Who | Action |
| --- | --- |
| Coordinator | Reconcile any [finalized verdicts](deep-work/review-report.md#finalize-and-apply). Create or open authorized tasks and assign eligible work by dependency order. Use a named wave if several independent tasks need coordinated scheduling. |
| Implementer | Implement the assigned changes, check each acceptance criterion, and record what ran and what happened. Hand off eligible tasks as a [review batch](deep-work/review-batch.md). |
| Independent Reviewer | Check the batch using the [verification checklist](deep-work/verification.md) and return a [finalized report](deep-work/review-report.md) with verdicts and any requested [release sign-off](deep-work/release-signoff.md). |
| Coordinator | Apply finalized verdicts, handle follow-ups, and make the loop decision below. |

The same person or agent may coordinate and implement. Coordinate shared-file edits and give one role at a time ownership of each ledger entry.

| Decision | Condition |
| --- | --- |
| **Done** | All tasks required by the user's scope are verified and any requested release sign-off is approved. |
| **Continue** | Required implementation or verification can still proceed. |
| **Pause** | Required work remains and none can proceed. Record the affected tasks, blocker, and what would unblock them. |
