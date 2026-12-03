# Review report

A review report records what the [batch](review-batch.md) tested and the verdict for each task. Use the [template](../../review/iterations/TEMPLATE.md), link detailed evidence, and state what could not be checked.

## Verdicts

Give each task one verdict using the first matching row. Include its acceptance checks and any required combined checks that affect it.

| Verdict | Meaning | Record |
| --- | --- | --- |
| **Needs changes** | A required check failed. | The failed criterion or combined check, fix, and check to rerun. |
| **Unverified** | A required check has insufficient evidence. | The missing check or prerequisite. |
| **Verified** | All required checks passed. | Observed results and evidence. |

Link each [finding](finding.md) to the affected criterion or combined check, or record it as separate follow-up work. Reuse the reviewed task for fixes or checks needed to verify it. Queue separate work only if authorized. Link a new regression task to the earlier task when its record is available.

## Finalize and apply

1. The Reviewer records each verdict with its decisive criteria, observed results, and evidence gaps in the report. Link supporting files that will stay available after ledger pruning.
2. Record follow-up dispositions and any requested [release decision](release-signoff.md). Set the report to **Finalized** and send its link to the Coordinator.
3. The Coordinator applies [task transitions](task.md#states) only to entries still pending review with that report as their current review. In the same edit, move the report link to **Evidence**. Use this step again when resuming.

Keep reports and evidence while they support live tasks or the current release candidate. Other reports are disposable logs.
