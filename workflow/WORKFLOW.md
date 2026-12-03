# Workflow

This document defines the coordination loop between the ORCHESTRATOR, WORK, and independent REVIEWER agents. Their detailed duties are in [AGENT-ORCHESTRATOR.md](AGENT-ORCHESTRATOR.md), [AGENT-WORK.md](AGENT-WORK.md), and [AGENT-REVIEWER.md](AGENT-REVIEWER.md).

## Shared work records

The agents share the records in `workflow/work/`:

- [Active tasks](work/ACTIVE.md) lists scheduled tasks, owners, waves, dependencies, acceptance criteria, evidence, and status.
- [Iteration index](work/iterations/INDEX.md) links implementation records created from [the iteration template](work/iterations/TEMPLATE.md).
- [Completed-wave index](work/todos/INDEX.md) links verified completed tasks archived in files named `<wave-number>-wave.md`, created from [the completed-wave template](work/todos/TEMPLATE.md).
- [Review index](review/iterations/INDEX.md) links independent reports and identifies the latest report.

Keep task IDs, statuses, evidence, verdicts, wave assignments, and links consistent across these records. [CONTEXT.md](CONTEXT.md) is the authoritative product requirement source for product work. The reviewer also uses the supplied source code, tests, and application evidence.

## User interjections

A user may add a task or change task scope while the coordination loop is running. Treat that as a pause point:

1. Record each new task in the canonical [active task list](work/ACTIVE.md), mark it `(awaiting implementation instruction)`, and capture the requested scope and acceptance criteria. The active list is `work/ACTIVE.md`; `work/todos/` stores completed-wave records and does not contain an `ACTIVE.md`.
2. Pause the coordination loop. Do not start implementation for the new task, schedule it into a wave, or start a reviewer handoff. If review is already running, pause it at a safe checkpoint and preserve the current state and evidence.
3. When the user says to implement, have ORCHESTRATOR incorporate the waiting task into the wave plan, assign dependencies and ownership, update `ACTIVE.md`, and hand the plan to WORK. Resume the normal coordination loop from wave planning. If the user adds several tasks before authorizing implementation, plan them together for useful concurrency.

## Coordination loop

### 1. ORCHESTRATOR plans the work

After receiving a handoff from WORK, the ORCHESTRATOR reads `ACTIVE.md`, the latest implementation record, the latest review report, and the **New TODOs from latest review** section. It:

- Archives tasks that WORK marked `[x]` and `(completed)` after an independent **verified** verdict. Create a completed-wave record from `work/todos/TEMPLATE.md`, update `work/todos/INDEX.md`, preserve evidence and report links, and remove the archived entries from `ACTIVE.md`.
- Converts actionable new TODO suggestions into tasks in `ACTIVE.md` with stable IDs, acceptance criteria, owners, dependencies, and wave assignments. Retain tasks that need changes or more verification, with their evidence and next steps.
- Groups tasks into waves so independent tasks can proceed concurrently while dependencies and shared-file ownership remain explicit. Assign a single writer to shared schemas, shell composition, and build configuration. Schedule up to three implementation workstreams alongside the lead when capacity allows.

The ORCHESTRATOR hands WORK the updated active list and wave plan. See [orchestrator instructions](AGENT-ORCHESTRATOR.md).

### 2. WORK implements the assigned tasks

WORK implements the open tasks in the assigned waves, updates `ACTIVE.md` with progress and acceptance evidence, and coordinates integration. A task whose implementation and checks are complete is marked `(pending review)` with its checkbox still unchecked. Blocked or incomplete tasks stay open with the exact blocker or remaining work recorded.

Do not start a review while any active task is still being implemented or blocked. When every active task is ready and marked `(pending review)`, WORK runs integrated checks and creates or updates an iteration record from `work/iterations/TEMPLATE.md`. The record captures task IDs, changes, verification evidence, checks not run, and actionable suggestions from the latest review under **New TODOs from latest review**. WORK links it in `work/iterations/INDEX.md`.

WORK then prepares one handoff for the entire pending batch. Include the active task list, iteration record, product context, exact build or revision, launch steps, fixtures, test results, previous report, and anything needed to reproduce the review. See [WORK instructions](AGENT-WORK.md).

### 3. The independent REVIEWER reviews the full batch

Only after every active task is marked `(pending review)` does WORK start one independent reviewer for the batch. The reviewer follows [AGENT-REVIEWER.md](AGENT-REVIEWER.md), evaluates every pending task and the integrated experience, and records evidence and a per-task verdict in a new report under `review/iterations/`. The reviewer updates `review/iterations/INDEX.md` to identify the latest report.

The reviewer returns one of these verdicts for each pending task:

- **Verified**: acceptance criteria passed with evidence.
- **Needs changes**: implementation does not meet one or more criteria; specify the changes and verification needed.
- **Unverified**: available evidence is insufficient; specify the missing evidence or blocker.

### 4. WORK records the review and hands off

WORK reads the latest report and updates the iteration record with review verification evidence, report links, and actionable additional TODO suggestions. Do not duplicate tasks already marked **needs changes** or **unverified** in the active list as new suggestions.

For each **verified** task, WORK checks its box, marks it `(completed)`, and leaves it in `ACTIVE.md` for the ORCHESTRATOR. Tasks marked **needs changes** return to implementation as open unchecked tasks. **Unverified** tasks remain open with the required evidence or blocker recorded. WORK hands the updated iteration record, active list, report, and TODO suggestions to the ORCHESTRATOR.

### 5. ORCHESTRATOR begins the next cycle

The ORCHESTRATOR archives the verified completed tasks, resolves the new TODO suggestions into a wave plan, and updates `ACTIVE.md`. It hands the resulting task schedule back to WORK. The loop repeats until the stop conditions below are satisfied.

## Task and review rules

- Add every task to `ACTIVE.md` before implementation. Use a stable ID, owner, acceptance criteria, dependencies, and wave assignment.
- Keep an unchecked task open until it is independently verified. Implementation completion alone does not complete a task.
- Keep completed tasks in `ACTIVE.md` only between WORK's review handoff and ORCHESTRATOR's archive step. The archive preserves the task's ID, acceptance evidence, verdict, and report link.
- Give every actionable in-scope reviewer finding a task ID and acceptance criteria when ORCHESTRATOR adds it to `ACTIVE.md`. Link it to the report and retain severity and reproduction details. Combine duplicates only if all affected workflows and acceptance conditions remain represented.
- Keep out-of-scope suggestions and scope decisions in the review report.
- Request follow-up review only after all active tasks in that batch are ready together. Review all pending tasks in one batch, not task-by-task.

## Stop conditions

Stop only when the latest independent review meets the [review threshold](#review-threshold) before rounding and every in-scope task is independently verified and archived. The review report, iteration record, active list, and completed-wave records must agree. An unresolved failure, blocker, or missing verification for an in-scope requirement means work continues. If progress depends on user input or an external change, record the precise blocker and continue other ready work where possible.

## Review threshold

The independent review must score at least **8/10 overall before rounding**. Use the harmonic-mean formula and pending-task scoring defined in [AGENT-REVIEWER.md](AGENT-REVIEWER.md#report-and-scoring).