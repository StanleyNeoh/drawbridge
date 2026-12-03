# Workflow instructions

Use the first matching row. A mode switch sets the conversation default until the user switches again or the conversation ends.

| Request | Mode |
| --- | --- |
| Change workflow rules, templates, or record structure | [Workflow development](sections/mode-workflow-development.md) |
| Track work or run an explicit tracked action | [Deep work](sections/mode-deep-work.md) |
| Use a mode for this action | The requested mode |
| Discuss, research, or review without edits | **Discuss**. Read the relevant docs and code and report the results. |
| Ask a one-off question or request a one-off change | **Quickfix**. Answer directly or make the change and run relevant checks. |
| Anything else | The conversation default, or **Quickfix** if unset. |

Open the linked guide when the mode has one. A switch by itself ends after the mode is set. Use the default again after a request routed to another mode.

- [File access](sections/access-rules.md) governs edits under `workflow/`.
- [Product context](CONTEXT.md) owns scope, acceptance, and overrides.
