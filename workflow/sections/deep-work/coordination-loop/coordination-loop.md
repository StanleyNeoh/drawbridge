# Coordination loop

## Agents involved

- [Orchestrator](../orchestrator/orchestrator.md) plans waves, assigns tasks, manages dependencies, and archives verified work.
- [Reviewer](../reviewer/reviewer.md) independently verifies the handed-off batch and writes the report.
- [Worker](../worker/worker.md) implements tasks, records acceptance evidence, and hands off the batch to the Reviewer.

## Loop steps

1. The [Orchestrator](../orchestrator/orchestrator.md#orchestration-workflow) plans the wave and hands the assigned tasks to the Worker.
2. The [Worker](../worker/worker.md#workflow) implements and checks all active waves, then hands the batch and its evidence to the Reviewer.
3. The [Reviewer](../reviewer/reviewer.md#workflow) independently verifies the batch, publishes the report, and [updates the task states](../reviewer/update-completed-tasks.md) in `ACTIVE.md`.
4. The Reviewer [decides whether to terminate the loop](../reviewer/stop-conditions.md). If the loop continues, the Reviewer [hands the report directly to the Orchestrator](../reviewer/handoff-to-orchestrator.md).
5. The [Orchestrator](../orchestrator/orchestrator.md#orchestration-workflow) archives verified tasks. Plan the next wave if the loop continues and work remains.

## Stop condition

- Use [stop conditions](../reviewer/stop-conditions.md) when deciding whether to finish, pause for blocked work, or plan another round for a release candidate.
