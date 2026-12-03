# Release sign-off

Release sign-off is the independent approval of an exact release candidate. Track candidate verification as a task and review it in an application or mixed batch. Scoped reports can contribute checks they verified on that same candidate.

Approve release in the [report's Overall section](../../../review/iterations/TEMPLATE.md#overall) when all three conditions hold.

- The candidate's release-verification task is verified.
- Its release review's [unrounded overall score](overall-scoring.md) is at least 8/10.
- All required release checks have passed. Check [SHELVED.md](../../../work/SHELVED.md) for outstanding release prerequisites.

If approval is pending, record the missing check or specific score deductions and the next action. When relying on earlier sign-off, use the highest-numbered completed report covering release verification for the same candidate. If a completed verification task needs a further release review, schedule a follow-up task linked to the candidate and prior report. A new candidate needs its own sign-off.

Record release sign-off as `N/A` for other reviews. Other application and mixed reports still record their numerical threshold result.
