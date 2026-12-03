# Code quality review

## Scope

- Inspect the source code for adherence to coding standards, readability, and maintainability.
- Verify proper handling of data and UI boundaries, storage schemas, and recovery mechanisms.
- Check for secure handling of credentials and request authorization.
- Review concurrency control and handling of stale writes.
- Ensure error paths are properly managed and provide meaningful feedback.
- Assess the coverage and quality of automated tests.
- Confirm that another agent can reproduce the build and tests from documented commands.

## When to penalise

Deduct for observed deviations from the expected behavior, including the following.

- poor readability
- lack of maintainability
- insecure handling of credentials or authorization
- improper concurrency control
- unhandled error paths
- insufficient test coverage

## Scoring

Score this category from 1 to 10 using the [scoring rubrics](scoring-rubrics.md). Record the score and explain it with observed evidence, deductions, and coverage limits. For a documentation-only review, record `N/A`.
