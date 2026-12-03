# Stop conditions

Apply these rules to the user's authorized scope. The Reviewer records the decision and reason in the draft report after recording follow-ups and verdicts. When no review can proceed, the Orchestrator applies the rules in the [coordination loop](../coordination-loop/coordination-loop.md).

- **Terminate** when the in-scope tasks are independently verified and any required [release sign-off](release-signoff.md) is approved.
- **Continue** when required implementation or verification can still proceed.
- **Pause** when a blocker prevents further progress. Record the affected tasks, missing prerequisites, and what would unblock them.

## Product release

Use the [release sign-off guide](release-signoff.md) for candidate verification and approval.

## Blocked work

A pause can include unavailable independent review. Keep eligible tasks pending review while waiting for a Reviewer. Resume when a check can proceed, a Reviewer becomes available, or the user [restores an eligible task](../user/task-shelve.md#restore-a-task) or authorizes new in-scope work.
