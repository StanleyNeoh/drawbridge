# Apply review verdicts

After drafting the report and recording follow-up task IDs, update each reviewed entry in [ACTIVE.md](../../../work/ACTIVE.md). Link its verdict in the report. Use the [task state and checkbox rules](../tasks/task-states.md).

## Verdicts and task states

| Verdict | State | Evidence or next action |
| --- | --- | --- |
| Verified | `(completed)` | Every criterion passed with recorded evidence. |
| Needs changes | `(needs changes)` | A criterion failed. Record the fix and the check to rerun. |
| Unverified | `(unverified)` | Evidence is insufficient. Record the missing check or prerequisite. |

The Orchestrator [reopens actionable work or shelves blocked entries](../orchestrator/plan-the-work.md#rework-and-blockers).
