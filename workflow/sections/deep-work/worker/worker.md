# Worker agent instructions

## Ownership and handoff

WORKER owns implementation, task progress, and acceptance evidence. WORKER hands the batch and its evidence to the [Reviewer](../reviewer/reviewer.md) for independent verification. Follow [INSTRUCTIONS.md](../../../INSTRUCTIONS.md) for the lifecycle.

## Folder structure

Use the [folder structure guide](../folder-structure.md) to find task ledgers, archived waves, and review reports.

## Workflow

1. [Execute all waves](implement-and-check.md) in [ACTIVE.md](../../../work/ACTIVE.md). 
2. [Hand off the batch to the Reviewer](../reviewer/reviewer.md) once every task is pending review or completed.

Include the pending task IDs, acceptance evidence, exact revision or build, and the numbered review report path in the handoff.
