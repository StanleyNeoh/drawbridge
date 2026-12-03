# Agent modes

## Available modes

[Quickfix](mode-quickfix.md) · [Discuss](mode-discuss.md) · [Deep work](mode-deep-work.md) · [Workflow development](mode-workflow-development.md)

## Choose a mode

Use the first matching row.

| When | Mode |
| --- | --- |
| The request changes workflow rules, templates, or record structure. | Workflow development |
| The user has explicitly selected a mode. | The selected mode |
| The user asks to track work or run a Deep work action. | Deep work |
| Any other request. | Quickfix (default) |

An explicit selection lasts until the user switches modes or the conversation ends. After a workflow change, return to the selected mode. Answer side questions in the current mode and resume any authorized tracked work.

Follow the [access rules](access-rules.md) when editing files under `workflow/`.
