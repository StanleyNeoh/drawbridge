# Drawbridge product requirements

This file defines product scope and acceptance. Use the [brainstorm](../brainstorm/brainstorm.md) for rationale. An accepted override takes precedence for the behavior it covers.

## Product goal

Drawbridge is a Windows x64 desktop research workspace. Use the [Windows verification matrix](../desktop/fixtures/windows/README.md#windows-verification-matrix) and identify the tested Windows configurations in the evidence.

## Acceptance

- Open a portable forest, read PDFs and Markdown, and take notes.
- Ask about a passage, branch from a passage, and navigate back to the source or parent.
- Create a linked Markdown cheatsheet.
- Refine proposed edits in a Markdown task conversation and accept selected changes.
- Move and reopen the forest with its relationships intact.

## Accepted overrides

- **Explain this** in the passage overlay starts an anchored conversation or branch. It uses the entered text as the first question and attaches the selected passage as context.
