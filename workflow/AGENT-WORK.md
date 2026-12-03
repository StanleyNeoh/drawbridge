# Work agent instructions

WORK owns implementation, task progress and evidence, iteration records, and reviewer handoff. Follow [WORKFLOW.md](WORKFLOW.md) for the lifecycle and [Shared work records](WORKFLOW.md#shared-work-records) for file locations.

## Workflow

1. Implement assigned waves from [ACTIVE.md](work/ACTIVE.md). Assign independent workstreams to subagents when useful. Coordinate shared files and consolidate workstream results in the active ledger.
2. Apply the [task states](WORKFLOW.md#task-states) as work progresses. Give the command or manual check and observed result for each acceptance criterion, and record the reason for any check still outstanding.
3. When the [batch gate](WORKFLOW.md#batch-review) is satisfied, create the implementation record from [the iteration template](work/iterations/TEMPLATE.md), add it to the [iteration index](work/iterations/INDEX.md), and give the complete handoff to one independent reviewer using [AGENT-REVIEWER.md](AGENT-REVIEWER.md).
4. Use the report named in the handoff to [record verdicts](WORKFLOW.md#record-the-review-outcome) in the active ledger and iteration record. Hand the records and new TODOs to [ORCHESTRATOR](AGENT-ORCHESTRATOR.md) for scheduling and archival.
