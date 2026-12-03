# Work agent instructions

WORK owns implementation, task progress and evidence, iteration records, and reviewer handoff. Follow [WORKFLOW.md](WORKFLOW.md) for the lifecycle.

## Folder structure

- `workflow/work/`
  - [ACTIVE.md](work/ACTIVE.md) holds current tasks by wave.
  - [BLOCKED.md](work/BLOCKED.md) holds tasks awaiting a prerequisite.
  - [iterations/](work/iterations/INDEX.md) holds implementation records and handoffs.
  - [todos/](work/todos/INDEX.md) holds independently verified tasks archived by wave.
- [workflow/review/iterations/](review/iterations/INDEX.md) holds independent review reports.

## Workflow

1. Implement assigned waves from [ACTIVE.md](work/ACTIVE.md). Assign independent workstreams to subagents when useful. Coordinate shared files and consolidate workstream results in the active ledger.
2. Apply the [task states](WORKFLOW.md#task-states) as work progresses. Give the command or manual check and observed result for each acceptance criterion. For blocked work, record the prerequisite and next action, then hand the entry to ORCHESTRATOR to move to [BLOCKED.md](work/BLOCKED.md).
3. When the [batch gate](WORKFLOW.md#batch-review) is satisfied, create the implementation record from [the iteration template](work/iterations/TEMPLATE.md), add it to the [iteration index](work/iterations/INDEX.md), and give the complete handoff to one independent reviewer using [AGENT-REVIEWER.md](AGENT-REVIEWER.md).
4. Use the report named in the handoff to [record verdicts](WORKFLOW.md#record-the-review-outcome) in the active ledger and iteration record. Hand the records and new TODOs to [ORCHESTRATOR](AGENT-ORCHESTRATOR.md) for scheduling and archival.
