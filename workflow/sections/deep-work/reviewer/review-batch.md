# Review batch

A review batch is a fixed set of `(pending review)` tasks in [ACTIVE.md](../../../work/ACTIVE.md) tied to one exact revision or build. It may cover part of a [wave](../tasks/wave.md), or tasks from several waves. A Reviewer must have had no role in implementing the changes under review.

## Gate and handoff

The Worker submits a batch when it has at least one eligible task and the checks on the combined changes pass. On failure, record the result and return affected tasks to `(open)`. To hand off an unaffected subset, rerun the combined checks on the exact revision or build for that subset.

The Orchestrator assigns the next unused report number, counting drafts and outstanding handoffs. The Worker sends the Reviewer the report path, task IDs, user-authorized scope, acceptance evidence, combined check results, and revision or build identifier. Include hashes for uncommitted changes or build artifacts as needed to identify the reviewed input.

If no independent Reviewer is available, keep the tasks pending review. Continue other eligible work or apply the [pause rule](stop-conditions.md#blocked-work).

## Review input

[Confirm the handoff](read-active-tasks.md) before starting verification. Review tasks that become ready later in a subsequent batch.
