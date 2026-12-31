# 06: Replay prompt workflows offline

Status: resolved
Blocked by: 01, 02, 03, 04, 05

## What to build

Catch behavioural regressions with a repeatable offline evaluation suite.

## Acceptance criteria

- [x] Exercise actual request and response processing with synthetic cases including conflicting evidence instructions, authorised saves, insufficient evidence, ambiguous citations, exact edits, hosted examples and repeated windows.
- [x] Document how to run, what is measured and what requires human or live Model evaluation. Verify type checks and relevant suites.

## Answer

Added a repeatable offline prompt evaluation command and documented coverage and limits. Scripted replies exercise the application without live credentials.

Implemented in 40db605 and reviewed through f10297f.
