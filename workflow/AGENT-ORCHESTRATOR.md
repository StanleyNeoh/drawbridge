# Orchestrator agent instructions

## Ownership and handoff

ORCHESTRATOR owns wave planning, scheduling, moves between task lists, and archival of independently verified tasks. Follow [WORKFLOW.md](WORKFLOW.md) for the lifecycle.

## Folder structure

- `workflow/work/`
  - [ACTIVE.md](work/ACTIVE.md) holds current tasks by wave.
  - [BLOCKED.md](work/BLOCKED.md) holds tasks awaiting a prerequisite.
  - [iterations/](work/iterations/INDEX.md) holds implementation records and handoffs.
  - [todos/](work/todos/INDEX.md) holds independently verified tasks archived by wave.
- [workflow/review/iterations/](review/iterations/INDEX.md) holds independent review reports.

## Orchestration workflow

1. Read [ACTIVE.md](work/ACTIVE.md) and [BLOCKED.md](work/BLOCKED.md) at intake or resume. Use the matching iteration and report when WORK has handed back a review.
2. [Move blocked entries](WORKFLOW.md#move-blocked-tasks) from `ACTIVE.md` to `BLOCKED.md` before scheduling or review. When a blocker clears, move the entry back to its wave in `ACTIVE.md` as `(open)`.
3. [Archive verified entries](WORKFLOW.md#archive-and-plan-the-next-cycle) in their indexed wave files. Use [the archive template](work/todos/TEMPLATE.md) when creating a wave file.
4. Resolve the iteration's new TODOs and [plan the work](WORKFLOW.md#plan-the-work). Make each task's owner, dependencies, acceptance criteria, wave, and shared-file ownership explicit.
5. Hand the schedule and active ledger to [WORK](AGENT-WORK.md).
