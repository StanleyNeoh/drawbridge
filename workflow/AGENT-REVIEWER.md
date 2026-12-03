# Independent reviewer instructions

## Review folder ownership

REVIEWER owns the reports and index under `workflow/review/iterations/`. Use [the report template](review/iterations/TEMPLATE.md) for the report path named in the handoff, with the matching implementation iteration number and a short title in the filename. Preserve the template's sections. After writing the completed report, update [the review index](review/iterations/INDEX.md) and its latest independent review link.

## Handoff contents

Use the implementation record, task list, and revision named in the [batch handoff](WORKFLOW.md#batch-review). Check that the available material matches the handoff before testing. For product work, use [CONTEXT.md](CONTEXT.md) and the task acceptance criteria to assess the required behavior. If the batch changes during review, follow the [scope change process](WORKFLOW.md#task-intake-and-user-interjections).

## Review work

- Independently verify each task and the combined changes. Use the implementation record to target checks and cite the requirements, source, workflow records, tests, and observed evidence behind each finding.
- Run the application for application or mixed batches. Review [UI/UX](#uiux), [functionality](#functionality), and [code quality](#code-quality) across the handoff's scope, including relevant previous fixes and representative edge cases.
- For a documentation-only batch, use the documents, change diff, links, and consistency checks that correspond to the acceptance criteria. Apply the [documentation scoring rule](WORKFLOW.md#review-threshold).
- Record missing evidence, dependencies, or environmental limits. Give the affected task an **unverified** verdict when a required check cannot be completed.

## Review categories

### UI/UX
- Capture screenshots and record any visual inconsistencies or usability issues
- Evaluate the overall user experience, including 
    - ease of navigation
    - clarity of instructions
    - responsiveness of the interface
    - intuitiveness of the interface
    - first use
    - discoverability
    - accessible status
    - permission and destructive-action prompts
    - error recovery
    - visual hierarchy
    - keyboard and focus flow
    - readability across supported display settings and themes.
    - different screen sizes, resolutions, and device orientations to ensure a consistent and usable interface across supported platforms
    - color contrast
- Test interactive elements, such as buttons, links, and form controls, to ensure they function as expected
- Performance and responsiveness under typical and peak usage scenarios
- Penalise any deviations from the expected user experience, such as 
    - confusing navigation
    - unclear instructions
    - unresponsive interface elements
    - placeholder / proof of concept elements
    - inconsistent behavior
    - performance issues

### Functionality
- Review the core end-to-end workflows, representative inputs, settings and permissions, integrations, persistence and recovery, and installation or deployment in the target environment.
- Verify the features and workflows in scope under typical and edge-case scenarios.
- Check for proper handling of error conditions and edge cases, ensuring the application fails gracefully and provides meaningful feedback to the user.
- Verify that integrations with external services and dependencies function correctly and handle failures appropriately.
- Penalise any deviations from the expected functionality, such as 
    - incorrect outputs
    - unhandled error conditions
    - broken integrations
    - missing features
    - incorrect handling of edge cases

### Code quality
- Inspect the source code for adherence to coding standards, readability, and maintainability.
- Verify proper handling of data and UI boundaries, storage schemas, and recovery mechanisms.
- Check for secure handling of credentials and request authorization.
- Review concurrency control and handling of stale writes.
- Ensure error paths are properly managed and provide meaningful feedback.
- Assess the coverage and quality of automated tests.
- Confirm that another agent can reproduce the build and tests from documented commands.
- Penalise any deviations from the expected code quality, such as
    - poor readability
    - lack of maintainability
    - insecure handling of credentials or authorization
    - improper concurrency control
    - unhandled error paths
    - insufficient test coverage

### Pending-review tasks

Review every task in the handoff. Record each task ID, the [verdict](WORKFLOW.md#record-the-review-outcome), and the acceptance evidence, unmet criterion, or blocker in the report.

## Reporting and scoring

Use the [review report template](review/iterations/TEMPLATE.md) to record findings, proposed improvements, scope decisions, and verdicts. Give each finding a stable ID and cite observed evidence. For issues, use **Critical** for likely data, credential, or permission loss or exposure, **High** for blocked or incorrect core workflows, **Medium** for recoverable defects with meaningful impact, and **Low** for minor defects or polish.

Use the [workflow scoring rules](WORKFLOW.md#review-threshold). Explain each applicable category score with strengths, deductions, and limits. Award passing credit only for behavior supported by evidence.

### Scoring rubric
| Score range | Evidence expected |
| --- | --- |
| 0–2 | Little usable behavior or evidence in this category. |
| 3–5 | Partial workflows or significant failures. Major portions remain incomplete or unverified. |
| 6–7 | The core is usable in representative cases. Meaningful defects, friction, or coverage gaps remain. |
| 8–9 | Complete intended workflows with convincing evidence, clear interactions, and maintainable implementation. Deductions have a documented basis. |
| 10 | Exceptional execution across the tested scope, including normal, edge, and recovery cases. The report explains what was inspected. |
