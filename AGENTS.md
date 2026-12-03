# Drawbridge agent instructions

## Task lifecycle

1. Read [INSTRUCTIONS.md](workflow/INSTRUCTIONS.md) and open the [active task list](workflow/work/ACTIVE.md) before starting. Use [Shared work records](workflow/WORKFLOW.md#shared-work-records) to find prior work and reviews.
2. Register new tasks as unchecked entries and update existing tasks by ID. Follow the [intake rules](workflow/WORKFLOW.md#task-intake-and-user-interjections) and use the [task states](workflow/WORKFLOW.md#task-states) to record progress, blockers, and evidence.
3. After implementation and task acceptance checks pass, mark the task `(pending review)` with its checkbox unchecked. When the nonempty active list is entirely `(pending review)`, follow the [batch review process](workflow/WORKFLOW.md#batch-review) and give one independent reviewer [AGENT-REVIEWER.md](workflow/AGENT-REVIEWER.md).
4. WORK records the [review verdicts](workflow/WORKFLOW.md#record-the-review-outcome) in the active list. ORCHESTRATOR [archives verified tasks](workflow/WORKFLOW.md#archive-and-plan-the-next-cycle) in their wave files.
