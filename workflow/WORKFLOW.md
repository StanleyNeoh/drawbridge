# Workflow

This document defines the coordination loop between the ORCHESTRATOR, WORK, and independent REVIEWER agents. Their detailed duties are in [AGENT-ORCHESTRATOR.md](AGENT-ORCHESTRATOR.md), [AGENT-WORK.md](AGENT-WORK.md), and [AGENT-REVIEWER.md](AGENT-REVIEWER.md).

## Shared work records

- [Active tasks](work/ACTIVE.md) tracks owners, waves, dependencies, acceptance criteria, evidence, and status for the current work.
- [Blocked tasks](work/BLOCKED.md) holds tasks awaiting a prerequisite, with their original wave, blocker, evidence, and next action.
- [Iteration index](work/iterations/INDEX.md) links implementation records created from [the iteration template](work/iterations/TEMPLATE.md).
- [Completed-wave index](work/todos/INDEX.md) links verified tasks archived in files named `<wave-number>-wave.md`, created from [the completed-wave template](work/todos/TEMPLATE.md).
- [Review index](review/iterations/INDEX.md) lists reviews and identifies the latest completed independent report. REVIEWER owns the reports and this index under `workflow/review/`.

Keep task IDs, states, evidence, verdicts, waves, and links consistent across the records. Use [CONTEXT.md](CONTEXT.md) as the authority for product requirements. When a later task explicitly supersedes an earlier criterion or decision, link both task IDs and preserve the earlier evidence. Review the current behavior against the later requirement.

## Task intake and user interjections

Carry out user requests immediately, including interjections during other work. Skip task registration and updates to the active, blocked, and archived task records for direct requests unless the user explicitly asks to change those records. Resume interrupted work afterward and apply the handoff rules if the change affects a review.

Add a TODO only when the user explicitly asks to add one. Record it in [ACTIVE.md](work/ACTIVE.md) with an unchecked checkbox, stable ID, title, and acceptance criteria. ORCHESTRATOR assigns the owner, wave, and dependencies before tracked implementation begins.

If the user asks to add a TODO for later, mark it `(awaiting implementation instruction)` and pause the loop at a safe checkpoint. Once the user authorizes implementation, plan all waiting tasks that the authorization covers.

For a scope change to tracked work, update the existing entry under its task ID. Return affected pending tasks to `(open)` and record what evidence needs updating. If a task is added or its scope changes during review, pause the review and preserve its observations. Resume from planning and issue a new handoff when the [batch gate](#batch-review) is satisfied. Apply verdicts only to the task list, criteria, and revision named in their handoff.

## Task states

Put the state in the task title and keep the task's next action and evidence on its entry.

| State | Checkbox | Meaning |
| --- | --- | --- |
| `(awaiting implementation instruction)` | `[ ]` | Recorded for later. Resume when the user authorizes implementation. |
| `(open)` | `[ ]` | Scheduled or in progress. |
| `(blocked)` | `[ ]` | Work or a required check cannot proceed. Record the blocker and next action. ORCHESTRATOR moves the task to [BLOCKED.md](work/BLOCKED.md) so scheduling and batch review can proceed. |
| `(pending review)` | `[ ]` | Implementation and task acceptance checks are complete, with evidence recorded. |
| `(needs changes)` | `[ ]` | Independent review found an unmet criterion. Record the fix and the check to rerun. |
| `(unverified)` | `[ ]` | Independent review found insufficient evidence. Record the missing check or blocker. |
| `(completed)` | `[x]` | Independently verified. The entry is waiting for ORCHESTRATOR to archive it. |

## Coordination loop

### Move blocked tasks

Before planning or review, ORCHESTRATOR moves each `(blocked)` entry from [ACTIVE.md](work/ACTIVE.md) to [BLOCKED.md](work/BLOCKED.md). Preserve the task ID, wave, owner, dependencies, criteria, evidence, blocker, and next action. When a blocker clears, move the task back to its wave in `ACTIVE.md` as `(open)` and schedule its next action.

### Plan the work

ORCHESTRATOR can start from a new assignment, resume from the active ledger, or take a handoff from WORK. Read the matching iteration and review records when they exist. Archive any verified entries left from the prior handoff before planning. The lead may carry out the ORCHESTRATOR and WORK roles in sequence. The reviewer must be independent of implementation.

Arrange the work in waves with explicit owners and dependencies, then hand the schedule to WORK. A task can use a dependency once the required output and supporting checks are available, including when that dependency is pending in the same review batch. Assign one writer per shared file and schedule up to three implementation workstreams alongside the lead when capacity allows.

### Implement and check

WORK implements the assigned tasks, records progress, and marks each task `(pending review)` once its acceptance checks pass. Once the active list contains only pending tasks and has at least one entry, run the required integrated checks for that batch. Return affected tasks to `(open)` after a failed check. When work or a required check cannot proceed, mark the task `(blocked)`, record the reason and next action, and hand it to ORCHESTRATOR for relocation. Recheck the batch after the records are updated. If a failure falls outside the current tasks, take it back to ORCHESTRATOR for planning before review.

### Batch review

ORCHESTRATOR moves blocked entries to `BLOCKED.md` and archives completed entries before WORK checks the gate. Start one independent reviewer when `ACTIVE.md` has at least one task, every active task is `(pending review)`, and the required integrated checks for that batch have passed. Awaiting and incomplete active tasks delay the batch.

Before starting REVIEWER, WORK writes and indexes an [iteration record](work/iterations/TEMPLATE.md). Use an unused iteration number across both indexes and give the corresponding report the same number. The handoff identifies the implementation record, the task IDs and criteria in the batch, the exact build or revision, the relevant requirements, the source and tests, the steps and environment for reproducing checks, fixtures, test results and limitations, the prior independent report if one exists, and the intended report path. Record skipped task IDs and blockers under limitations. For a working-tree review, include the base revision and the exact changes under review.

REVIEWER follows the [reviewer guide](AGENT-REVIEWER.md), verifies every handed-off task and the combined changes, and writes and indexes one [review report](review/iterations/TEMPLATE.md) for the iteration. If an independent reviewer is unavailable, WORK records the blocker and keeps the tasks pending until review can run.

### Record the review outcome

WORK reads the report named in the handoff and confirms it matches the revision and task scope. Apply the following verdicts to the handed-off tasks.

- **Verified** means the criteria passed with evidence. Set `[x]` and `(completed)`, link to the verdict, and leave the entry for ORCHESTRATOR.
- **Needs changes** means a criterion failed. Keep `[ ]`, set `(needs changes)`, and record the fix and required verification.
- **Unverified** means the evidence was insufficient. Keep `[ ]`, set `(unverified)`, and record the missing evidence or blocker.

Return a task to `(pending review)` after its fix or missing evidence passes the relevant checks. Apply the same [batch gate](#batch-review) to the next review.

WORK records the verdicts and report link in the iteration. In **New TODOs from latest review**, list new actionable findings from that report with their finding IDs, links, and proposed acceptance criteria. Link a finding about an existing task to that task in the review outcome. Use `None` when there are no new TODOs. Leave out-of-scope findings and scope decisions in the review report. Hand the updated records to ORCHESTRATOR.

### Archive and plan the next cycle

ORCHESTRATOR adds each independently verified `(completed)` task to its existing wave file. Create a wave file from the [completed-wave template](work/todos/TEMPLATE.md) only if that wave has no file. Preserve each task's ID, acceptance evidence, verdict, and report link. Check for the task ID in the destination before adding it, update the [completed-wave index](work/todos/INDEX.md), then remove the archived entry from the active list.

Check new TODOs against the active list, blocked list, and completed waves before creating tasks. Record the task ID that covers each finding in the iteration record. Preserve severity, reproduction steps, and acceptance conditions when combining duplicates. Carry forward outstanding tasks and plan the next wave.

## Stop conditions

The workflow completes once every in-scope task is independently verified and archived and the records agree. Product release also requires the most recent independent application review for the release candidate to pass the [review threshold](#review-threshold) under the current rubric. If the candidate still needs fixes or verification, plan tasks from the report's findings and evidence gaps even if the previous batch is fully archived.

When the active list is empty and unfinished tasks are in `BLOCKED.md`, pause the loop until a blocker clears or new work arrives. An individual assignment can be delivered while it is pending independent review of its batch.

## Review threshold

Score pending tasks as `10 × verified tasks / total pending tasks in the handoff`. A batch has at least one task.

Application reviews, including mixed batches, score UI/UX, functionality, code quality, and pending tasks out of 10. The overall score is `4 / (1/UI + 1/functionality + 1/code quality + 1/pending tasks)`. If any category is zero, the overall score is zero. Record the category scores, unrounded overall score, and threshold result. Display the overall score to one decimal place. The release threshold is **8/10 before rounding**.

For a documentation-only batch, score the pending tasks and mark the application categories, overall score, and release threshold as `N/A`. Its task verdicts apply to that batch. Use a product review of the release candidate for release sign-off. Compare scores across reports only when the rubric and scope are comparable.
