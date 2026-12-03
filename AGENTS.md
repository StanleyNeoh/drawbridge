# Drawbridge agent instructions

## Task lifecycle

1. Read [INSTRUCTIONS.md](workflow/INSTRUCTIONS.md) and open the [active task list](workflow/work/ACTIVE.md) before starting. Use [Shared work records](workflow/WORKFLOW.md#shared-work-records) to find prior work and reviews.
2. Follow the [intake rules](workflow/WORKFLOW.md#task-intake-and-user-interjections) for user requests. For tracked work, use the [task states](workflow/WORKFLOW.md#task-states) to record progress, blockers, and evidence by ID.
3. After a tracked task passes its acceptance checks, mark it `(pending review)` with its checkbox unchecked. When the [batch gate](workflow/WORKFLOW.md#batch-review) is satisfied, give one independent reviewer [AGENT-REVIEWER.md](workflow/AGENT-REVIEWER.md).
4. WORK records the [review verdicts](workflow/WORKFLOW.md#record-the-review-outcome) in the active list. ORCHESTRATOR [archives verified tasks](workflow/WORKFLOW.md#archive-and-plan-the-next-cycle) in their wave files.
