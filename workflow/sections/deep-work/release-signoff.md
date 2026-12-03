# Release sign-off

Release sign-off is independent approval of an exact packaged candidate. When requested, track it as a task and use this checklist as its acceptance criteria. Record the candidate's revision and package SHA-256 in its [review report](review-report.md).

| Required check | Evidence |
| --- | --- |
| Package and clean launch | Run the [documented build and packaged smoke checks](../../../desktop/README.md#build-and-verify-from-source). Extract and launch on a clean Windows x64 environment in the release scope. |
| Research workflow | Verify [product acceptance](../../CONTEXT.md#acceptance) on the candidate, including closing, moving, and reopening a populated forest. |
| Windows interaction | Run the [Windows verification matrix](../../../desktop/fixtures/windows/README.md#windows-verification-matrix). Record the tested Windows editions, builds, and configurations. |

Use prior evidence only for the same candidate and required environment. In the report, add a **Release decision** section. Record **Approved** once all checks pass and the release task is verified. Otherwise record **Pending** with the missing or failed checks and next action. A new candidate needs its own sign-off.
