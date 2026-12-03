# Verification checklist

Check each task against its acceptance criteria and verify how the batch changes work together. Record results, evidence, and coverage gaps. Identify the tasks affected by each failed or unchecked required combined check and use the [verdict rules](review-report.md#verdicts).

| Scope | Checks |
| --- | --- |
| UI and accessibility | Check navigation, controls, layout, response time, keyboard and focus, contrast, and error recovery. Capture evidence at relevant sizes, scales, and themes. |
| Functionality | Exercise affected [product requirements](../../CONTEXT.md) end to end. Cover relevant inputs, edge cases, permissions, persistence, integrations, and recovery. Use [desktop testing](desktop-testing.md) for interactive checks. |
| Code quality | Inspect readability, boundaries, authorization, concurrency, error handling, and test coverage. Run the relevant documented build and test commands. |
| Documentation | Check the diff, links, and the workflows or commands the change describes. |

Use every row that applies to the batch.
