# Coordination loop

Use the task IDs or scope from the user's request. Include release sign-off only when it is part of that scope.

1. The [Orchestrator](../orchestrator/orchestrator.md) plans the work and assigns the next eligible [wave](../tasks/wave.md).
2. The [Worker](../worker/worker.md) implements assigned tasks, records their evidence, and hands off each eligible [review batch](../reviewer/review-batch.md).
3. The [Reviewer](../reviewer/reviewer.md) independently verifies the batch and returns the completed report to the Orchestrator.
4. The Orchestrator archives verified work, then follows the [loop decision](../reviewer/stop-conditions.md). Resume at the first applicable step after a pause.

If no batch can proceed, the Orchestrator applies the same loop decision and records the outcome in the status update and relevant task entries.
