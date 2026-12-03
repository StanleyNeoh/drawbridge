# Stop conditions

After publishing the report and [updating task states](update-completed-tasks.md), record the review decision.

## Product release

Use the latest independent application or mixed review for the current release candidate. Record **Terminate** if the [unrounded overall score](overall-scoring.md) is **8/10 or higher**. Record **Continue** if the score is below 8/10 or the current candidate still needs the required product review.

## Documentation-only work

Record the overall score as `N/A`. Record **Terminate** when the report and task records account for every in-scope task and each task has been verified. Record **Continue** when verification has failed or remains incomplete. If blocked work has no actionable next step, record **Pause**, the blocker, and what would unblock it.

## Record the decision

Include the decision, reviewed revision, score or `N/A`, and the condition that determined the result. On **Continue**, follow the [handoff guide](handoff-to-orchestrator.md). On **Terminate**, skip that handoff. The Orchestrator archives verified tasks using the updated task entries and final indexed report. Preserve remaining task states, blockers, and follow-up work.

Leave tasks in [SHELVED.md](../../../work/SHELVED.md) outside the loop until the user explicitly restores them. An individual assignment can be delivered while its batch is pending independent review.
