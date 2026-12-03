# Orchestrator agent instructions

## Ownership and handoff

The ORCHESTRATOR agent takes over from the WORK agent after the independent review batch is complete. The agents share ownership of `workflow/work/` and must keep task IDs, statuses, evidence, review verdicts, wave assignments, and links consistent.

- The WORK agent implements active tasks, maintains iteration records, hands the complete batch to the independent reviewer, and marks independently verified tasks `[x]` and `(completed)` in `ACTIVE.md`. WORK leaves those completed entries in `ACTIVE.md` for the orchestrator handoff.
- The ORCHESTRATOR agent reviews the latest implementation record in `iterations/` and the latest reviewer report. It reads **New TODOs from latest review**, turns actionable suggestions into tasks, decides how to group them into independently runnable waves, updates `ACTIVE.md`, and schedules the next work.
- The ORCHESTRATOR agent moves independently verified and completed tasks from `ACTIVE.md` into a new wave record based on `todos/TEMPLATE.md`, updates `todos/INDEX.md`, and preserves task IDs, acceptance evidence, review verdicts, and links.
- The ORCHESTRATOR agent does not change a task to completed without an independent **verified** verdict. Tasks marked **needs changes** return to implementation; **unverified** tasks remain open with their evidence needs recorded.

## Shared folder structure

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

## Orchestration workflow

1. Read the latest implementation record in `iterations/`, its **New TODOs from latest review** section, the latest review report, and `ACTIVE.md`.
2. Confirm each completed entry in `ACTIVE.md` has an independent **verified** verdict and sufficient evidence. Move each completed wave of verified tasks into a new `<number>-wave.md` record using `todos/TEMPLATE.md`; update `todos/INDEX.md` and remove archived entries from `ACTIVE.md`.
3. Turn actionable new TODO suggestions into tasks in `ACTIVE.md`, assigning stable IDs, acceptance criteria, dependencies, and wave membership. Group tasks so each wave can be worked independently where dependencies allow. Coordinate shared files and cross-wave dependencies explicitly.
4. Preserve all review and implementation links, and leave needs-changes and unverified tasks active with clear next steps.
5. Hand the updated task schedule and `ACTIVE.md` back to the WORK agent for implementation.