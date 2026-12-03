# Review batch

A review batch is one or more pending tasks checked together on one exact revision or build. Its membership is fixed at handoff. An independent Reviewer had no role in implementing the changes under review.

## Gate and handoff

1. The Implementer runs checks on the combined changes for the exact review input. If a check fails, reopen the affected tasks and record the failure. Rerun the combined checks before submitting a smaller batch.
2. The Coordinator reuses the draft for the same task set, scope, and input, or creates one in [review/iterations](../../review/iterations/) from the [template](../../review/iterations/TEMPLATE.md). Use a unique filename such as `YYYY-MM-DD-<unique-suffix>.md`.
3. Record authorized scope, task IDs, combined results, and exact input. Link each task's criteria and evidence. Include a hash for a build or uncommitted changes when the commit alone cannot identify the input.
4. Set the draft as each task's current review and send it to the Reviewer. If no independent Reviewer is available, keep the tasks pending review and apply the [loop decision](../mode-deep-work.md#coordination-loop).

The Reviewer confirms the task links, scope, and reviewed input before applying the [verification checklist](verification.md). If the task set, scope, or input changes, mark the draft **Superseded** and clear its current review links. Apply the gate again for the revised batch.
