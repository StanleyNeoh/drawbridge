# Work folder instructions

The WORK and ORCHESTRATOR agents share ownership of `workflow/work/`. WORK owns task implementation, active task status and evidence, iteration records, and reviewer handoff. ORCHESTRATOR owns wave planning, scheduling, and archiving verified completed tasks. Both agents keep task IDs, status, acceptance evidence, dependencies, review outcomes, and links consistent across the folder.

## Folder structure

```text
workflow/work/
├── ACTIVE.md
├── iterations/
│   ├── <number>-<title>.md
│   ├── TEMPLATE.md
│   └── INDEX.md
└── todos/
    ├── <number>-wave.md
    ├── TEMPLATE.md
    └── INDEX.md
```

- `ACTIVE.md` tracks scheduled and open tasks in waves, plus verified tasks awaiting orchestrator archival. The orchestrator schedules new tasks here before implementation.
- `iterations/<number>-<title>.md` records implementation progress and review outcomes for one iteration. Create it from `iterations/TEMPLATE.md` before reviewer handoff. `iterations/INDEX.md` links every iteration update.
- `todos/<number>-wave.md` stores completed tasks grouped by wave. Create files from `todos/TEMPLATE.md`. `todos/INDEX.md` links each wave file.

## Workflow

1. Perform and implement all open tasks recorded in `ACTIVE.md` within the waves assigned by the orchestrator. Assign independent workstreams to subagents when useful and coordinate dependencies and shared files.
2. When each active task is implemented, update its status and evidence in `ACTIVE.md` and mark it `(pending review)`. Do not start the independent reviewer until every active task is marked `(pending review)`.
3. After all active tasks are marked `(pending review)`, create an iteration record from `iterations/TEMPLATE.md`. Include the task IDs, changes completed, verification evidence, and checks not run. Add the record to `iterations/INDEX.md`.
4. Only after the iteration record is ready and every active task is marked `(pending review)`, start the independent reviewer subagent using `AGENT-REVIEWER.md`. Hand over the complete active task list, iteration record, product context, build or revision, and verification instructions.
5. After review is complete, access the latest review report. Update the iteration record with review verification evidence and actionable new TODO suggestions under **New TODOs from latest review**, including their source finding and proposed scope, or write `None`. Do not add these suggestions to `ACTIVE.md`; the orchestrator will assign IDs, acceptance criteria, dependencies, and waves. For each task the reviewer marks **verified**, mark its checkbox `[x]` and status `(completed)` in `ACTIVE.md`; leave its entry there for the orchestrator handoff. Return **needs changes** tasks to implementation and keep **unverified** tasks open with the evidence needed to close them. Update indexes and preserve links to the report and per-task verdicts.
6. Hand off the updated work state to `AGENT-ORCHESTRATOR.md`, including the active task list with verified tasks marked completed, iteration record, latest review report, and any new TODOs. The orchestrator takes over task scheduling and completed-task archiving.

## Ongoing responsibilities

- Keep `ACTIVE.md` current with task IDs, owners, dependencies, acceptance criteria, status, blockers, and evidence.
- Record actionable suggestions from the latest report in the iteration record. Hand them to the orchestrator to assign IDs, dependencies, acceptance criteria, and waves in `ACTIVE.md`.
- Keep task IDs, statuses, acceptance evidence, dependencies, review outcomes, and links consistent across active tasks, iteration updates, review reports, and completed wave records.
- Mark a task completed only after the independent reviewer verifies it by setting its checkbox to `[x]` and status to `(completed)`; leave completed task entries in `ACTIVE.md` until the orchestrator archives them.

Follow [WORKFLOW.md](WORKFLOW.md) for the full task and batch-review process. The independent reviewer owns `workflow/review/`, as described in [AGENT-REVIEWER.md](AGENT-REVIEWER.md). The orchestrator shares ownership of `workflow/work/` as defined in [AGENT-ORCHESTRATOR.md](AGENT-ORCHESTRATOR.md).