# Task states

Put the state in the title of each live task entry. Use `[ ]` for every state except `(completed)`, which uses `[x]`.

| State | Ledger | Meaning |
| --- | --- | --- |
| `(awaiting implementation instruction)` | NEW | The user asked to record the task for later. |
| `(open)` | NEW or ACTIVE | Ready to plan or assigned for work. |
| `(pending review)` | ACTIVE | Implementation and task acceptance checks passed with evidence. |
| `(needs changes)` | ACTIVE | Review found a failed criterion. |
| `(unverified)` | ACTIVE | Review found insufficient evidence. |
| `(completed)` | ACTIVE until archival | The independent Reviewer verified every criterion. |
| `(shelved)` | SHELVED | The user set the task aside. |
| `(blocked)` | SHELVED | A prerequisite prevents required work or verification. |

The [Reviewer](../reviewer/update-completed-tasks.md) records verdicts. During [planning](../orchestrator/plan-the-work.md#rework-and-blockers), the Orchestrator reopens actionable rework or shelves blocked work. Follow the [restore rules](../user/task-shelve.md#restore-a-task) for tasks in SHELVED.
