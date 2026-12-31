# Consult applicable skills automatically

Users should be able to describe the work without knowing which skills are installed. At the start of a task and whenever its scope changes, match the decisions involved to the table below. For each match, resolve the skill by name, read its `SKILL.md`, and apply the relevant guidance before making the decision.

| When the work involves | Consult |
| --- | --- |
| Designing module boundaries, placing seams where behavior varies, or testing through a public interface | `codebase-design` |
| Assigning responsibilities, directing dependencies, splitting interfaces, or checking substitutability | `arch-solid` |
| Choosing a pattern for a concrete problem, such as adapting a Provider protocol or switching algorithms | `design-patterns` |
| Changing the boundary between the Workbench and the Tauri host, including IPC, process isolation or native permissions | `codebase-design`, `arch-solid` |
| Designing React component interfaces, explicit variants, or shared state ownership | `vercel-composition-patterns` |
| Improving React rendering, async work, or bundle performance | `vercel-react-best-practices` |
| Designing desktop controls, menus, shortcuts, window behavior, or accessibility | `desktop-ui-design` |
| Defining domain terms, updating the glossary, or writing or revising ADRs | `domain-modeling` |

Consult only the skills that apply. For example, changing a React component's public API calls for `vercel-composition-patterns`. If the change also addresses slow rendering, consult `vercel-react-best-practices` as well. Apply framework-specific advice only where Drawbridge uses that framework.

## Applying shared preferences

Treat shared preferences as defaults. Explicit user decisions and Drawbridge's platform and compatibility requirements take precedence. Follow established conventions without inferring folder or technology requirements from a single example.

Keep Drawbridge conventions local unless the user approves broader use. When updating shared preferences, follow the Skill Development process, use only relevant sources, and preview the changes for approval.
