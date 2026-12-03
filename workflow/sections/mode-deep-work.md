# Deep work mode

Use Deep work for tracked [tasks](deep-work/tasks/task.md).

## User actions

- [`request-task`](deep-work/user/task-intake.md) — Add a codebase change request to `NEW.md`.
- [`shelve-task`](deep-work/user/task-shelve.md) — Set aside an active task until you ask to restore it.
- [`request-review`](deep-work/worker/batch-review.md) — Request independent review of a batch that meets the review gate.
- [`implement-tasks`](deep-work/worker/worker.md#workflow) — Ask the Worker to implement and check every wave in `ACTIVE.md`.
- [`plan-new-tasks`](deep-work/orchestrator/plan-the-work.md) — Ask the Orchestrator to organize incoming tasks into waves.
- [`continue-loop`](deep-work/coordination-loop/coordination-loop.md) — Resume the coordination loop at the next applicable step.
- [`switch-mode`](modes.md) — Switch to the mode the user requests.

If user's prompt does not match any of the above actions, the system should guide the user to perform one of the listed actions or switch to the appropriate mode.
