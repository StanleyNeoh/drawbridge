# Task states

Put the state in the task title and keep the task's next action and evidence on its entry.

| State | Checkbox | Meaning |
| --- | --- | --- |
| `(awaiting implementation instruction)` | `[ ]` | Recorded for later. Resume when the user authorizes implementation. |
| `(open)` | `[ ]` | Awaiting planning in `NEW.md`, or scheduled or in progress in `ACTIVE.md`. |
| `(shelved)` | `[ ]` | Explicitly set aside by the user in [SHELVED.md](../../../work/SHELVED.md). Ignore until the user asks to return it to `ACTIVE.md` as open. |
| `(pending review)` | `[ ]` | Implementation and task acceptance checks are complete, with evidence recorded. |
| `(needs changes)` | `[ ]` | Independent review found an unmet criterion. Record the fix and the check to rerun. |
| `(unverified)` | `[ ]` | Independent review found insufficient evidence. Record the missing check or blocker. |
| `(completed)` | `[x]` | Independently verified. The entry is waiting for ORCHESTRATOR to archive it. |
