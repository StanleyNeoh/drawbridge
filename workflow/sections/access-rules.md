# Workflow file access

Read any file under `workflow/` in any mode. Edit only the files listed for the selected mode. All other files in `workflow/` are read-only in that mode.

In every mode, update [CONTEXT.md](../CONTEXT.md) when the user asks to record an accepted product requirement or override.

| Mode | Other editable files in `workflow/` |
| --- | --- |
| [Quickfix](mode-quickfix.md) (default) | None. |
| [Discuss](mode-discuss.md) | None. |
| [Deep work](mode-deep-work.md) | Task ledgers, completed-wave records, review reports, and supporting evidence in `work/` and `review/` as directed by the task or review. |
| [Workflow development](mode-workflow-development.md) | `INSTRUCTIONS.md`, guides in `sections/`, and workflow templates. Update affected task and review records when changing their format, location, or links. |

Edit any `TEMPLATE.md` only in Workflow development.
