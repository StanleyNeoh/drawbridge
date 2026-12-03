# Independent reviewer instructions

## Ownership and handoff

REVIEWER independently verifies the batch received from the [Worker](../worker/worker.md) against the [product brief](../../../CONTEXT.md) and task acceptance criteria. REVIEWER owns the task verdicts, task-state updates after review, category and overall scores, review report, and follow-up task creation. REVIEWER applies the [termination rules](stop-conditions.md) and hands the report to the [Orchestrator](../orchestrator/orchestrator.md) when the loop continues.

## Workflow

1. [Read the product brief](read-product-brief.md) in `CONTEXT.md`.
2. [Read the pending-review tasks](read-active-tasks.md) in `ACTIVE.md`.
3. [Perform the UI/UX check](category-uiux.md).
4. [Perform the functionality check](category-functionality.md).
5. [Perform the code quality check](category-codequality.md).
6. [Perform the pending-task checks](category-pendingtasks.md).
7. [Write and publish the review report](reporting.md).
8. [Add new follow-up tasks](new-task-creation.md) to `NEW.md`.
9. [Update the task states](update-completed-tasks.md) in `ACTIVE.md`.
10. [Decide whether to terminate the loop](stop-conditions.md).
11. [Hand off to the Orchestrator](handoff-to-orchestrator.md) if the decision is **Continue**.

Use the [MCP testing guide](mcp-testing.md) to set up and run tool-assisted checks. Apply the [independent verification rules](verify-batch.md) throughout steps 3–6.
