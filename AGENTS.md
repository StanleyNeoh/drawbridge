# Drawbridge agent instructions

## Task lifecycle

1. Read [INSTRUCTIONS.md](workflow/INSTRUCTIONS.md) and follow the [workflow task index](workflow/WORKFLOW.md#active-tasks) before starting work. Open the [active task list](workflow/work/ACTIVE.md) for assignments. Use the history links when you need a past task or review.
2. When given a new task, add an unchecked entry with a task ID and acceptance criteria to the active task list before starting it. Update the existing entry if the task is already listed. Keep progress, blockers, and evidence current on that entry.
3. Once the work and its checks are complete, append `(pending review)` to the task title, leave the checkbox unchecked, and record the acceptance evidence.
4. Once every task in the active list is marked `(pending review)`, ask one independent agent to review all pending tasks together. Follow the [batch review process](workflow/WORKFLOW.md#review-after-all-active-tasks-are-ready) and give the reviewer [AGENT-REVIEWER.md](workflow/AGENT-REVIEWER.md).
5. After the reviewer verifies the task, check it off, remove `(pending review)`, and record the review outcome. Move the verified entry to its wave file under `workflow/work/todos/`, keeping its ID and evidence links. Use the [completed task index](workflow/work/todos/INDEX.md) to find or register that file. If the reviewer requests changes, keep the task unchecked and remove the marker until the fixes are ready. If verification is blocked, leave the task unchecked and record the blocker.
