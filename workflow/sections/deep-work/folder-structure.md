# Deep work folder structure

- [workflow/CONTEXT.md](../../CONTEXT.md) is the authority for product requirements.
- `workflow/work/`
  - [NEW.md](../../work/NEW.md) holds incoming tasks until [ORCHESTRATOR](orchestrator/orchestrator.md) assigns them to a wave.
  - [ACTIVE.md](../../work/ACTIVE.md) tracks current tasks by wave.
  - [SHELVED.md](../../work/SHELVED.md) holds tasks the user explicitly set aside.
  - [todos/](../../work/todos/INDEX.md) indexes independently verified tasks archived in `<wave-number>-wave.md` files created from the [completed-wave template](../../work/todos/TEMPLATE.md).
- [workflow/review/iterations/](../../review/iterations/INDEX.md) lists independent review reports and identifies the latest completed report. REVIEWER owns the reports and index.

## Related material

- [task.md](tasks/task.md) covers task records, states, and actions.
