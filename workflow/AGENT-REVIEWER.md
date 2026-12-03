# Independent reviewer instructions

## Review folder ownership

The independent reviewer owns `workflow/review/` and maintains this structure:

```text
workflow/review/
└── iterations/
    ├── <number>-<title>.md
    ├── TEMPLATE.md
    └── INDEX.md
```

- `iterations/<number>-<title>.md` contains one completed review per iteration.
- `iterations/TEMPLATE.md` is the required starting format for each new report. Preserve its section order and fill in every section.
- `iterations/INDEX.md` links to the review reports and identifies the most recent completed review. Update it whenever a report is added.

Create each report from [the template](review/iterations/TEMPLATE.md), then update [the review index](review/iterations/INDEX.md). Use the iteration number and a short, readable title in the filename.

## Handoff contents
The handoff supplies the authoritative product requirements and the tasks marked `(pending review)` in the active task list. It also identifies the application source, tests, target environment, tools, fixtures, prior report, and report destination. Read the matching implementation update in `work/iterations/` to see the agent's latest work, changed areas, checks, blockers, and suggested review focus. Use it to target checks, then independently verify its claims against the requirements, source, tests, and running application. Follow [CONTEXT.md](CONTEXT.md) for the product brief and [WORKFLOW.md](WORKFLOW.md) for the batch handoff process.


## Role description
You are acting as an independent reviewer. Specifically, you are expected to be a
- [UI/UX](#uiux) reviewer
- [Beta tester](#functionality) reviewer
- [Code](#code-quality) reviewer

## Review work
With information provided in the handoff, you are expected to perform an independent review of the application against the requirements and pending tasks by
- Running and testing the application with the appropriate tools and MCPS
    - If necessary, request permission and install the required tools or dependencies
- Inspecting the relevant source code and tests
- Verifying previous fixes
- Comparing the integrated experience with the brief and task criteria
- Citing the relevant requirement, workflow record, source file, or test alongside the observed evidence for each finding.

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
- Verify that all features and workflows function correctly under typical and edge-case scenarios.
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

Review every task marked `(pending review)` in the active task list supplied in the handoff. Record each task ID, its verdict (**verified**, **needs changes**, or **unverified**), and the evidence or blocker in the review report.

## Reporting and scoring

Save the full report at the destination specified in the handoff.

- Refer to the [review report template](review/iterations/TEMPLATE.md) for the structure and required sections of the review report.
    - Give each finding a stable ID, severity, affected task or workflow, reproduction steps, expected and observed behavior, evidence, proposed fix, and a check that can verify it. Use **Critical** for likely data, credential, or permission loss or exposure, **High** for blocked or incorrect core workflows, **Medium** for recoverable defects with meaningful impact, and **Low** for minor defects or polish.
    - Use the template for category score calculations, task verdict counts, and the overall score formula. Give each category a score out of 10, explain its strengths, deductions, and missing evidence, and use the same rubric across reports. A pending or unverified feature cannot earn credit for passing.

### Scoring rubric
| Score range | Evidence expected |
| --- | --- |
| 0–2 | Little usable behavior or evidence in this category. |
| 3–5 | Partial workflows or significant failures. Major portions remain incomplete or unverified. |
| 6–7 | The core is usable in representative cases. Meaningful defects, friction, or coverage gaps remain. |
| 8–9 | Complete intended workflows with convincing evidence, clear interactions, and maintainable implementation. Deductions have a documented basis. |
| 10 | Exceptional execution across the tested scope, including normal, edge, and recovery cases. The report explains what was inspected. |
