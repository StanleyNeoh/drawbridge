# Orchestrator

The Orchestrator owns scheduling, task moves, and archival. Coordinate ledger edits with the Worker and Reviewer so one role edits a task entry at a time.

## Workflow

1. [Archive verified tasks](archive-completed.md) with finalized review verdicts.
2. Follow the report's [loop decision](../reviewer/stop-conditions.md), or assess the current scope if there is no report.
3. On **Continue**, [plan eligible tasks](plan-the-work.md) and hand the wave, task IDs, owners, and dependencies to the [Worker](../worker/worker.md). If a [review batch](../reviewer/review-batch.md) is already eligible, arrange its review.

Use the [folder guide](../folder-structure.md) to locate shared records.
