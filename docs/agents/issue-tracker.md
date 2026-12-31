# Issue tracker

Track specs and issues as Markdown files under `.scratch/`.

- Use one directory per feature at `.scratch/<feature-slug>/`.
- Save the spec as `spec.md` and each implementation ticket as `issues/<NN>-<slug>.md`. Start numbering at `01`.
- Create the corresponding file when a skill asks you to publish. Read the file at the supplied path or resolve the issue number within the relevant feature when a skill asks you to fetch a ticket.
- Record triage state in a `Status:` line near the top using [the triage labels](triage-labels.md). Append discussion under `## Comments`.

## Wayfinder

- Keep the map in `.scratch/<effort>/map.md` and numbered child tickets in `.scratch/<effort>/issues/`. Put the child question in the ticket body.
- Record the ticket type in `Type:` using `research`, `prototype`, `grilling`, or `task`. Use `Blocked by:` to list dependency numbers. A ticket is unblocked when every listed dependency has `Status: resolved`.
- Select the lowest-numbered open, unblocked, unclaimed ticket. Save `Status: claimed` before starting work.
- To resolve a ticket, add `## Answer`, set `Status: resolved`, and add a summary and link under Decisions-so-far in the map.
