# Drawbridge delivery goal

Deliver a Windows desktop research workspace that completes the workflow in [the brainstorm](brainstorm/brainstorm.md). A reader can open a portable forest, work from PDFs, Markdown, and chat, take notes, ask and branch from passages, create a linked Markdown cheatsheet, refine proposed edits in the Markdown task chat, and find the relationships again after moving the folder. Use [TODO.md](TODO.md) as the live implementation and feedback backlog.

## Review after every iteration

1. Before an iteration starts, record the assigned task IDs, the workflows expected to work, and the acceptance evidence. Keep the build runnable at the end of each iteration. An iteration may be a small prototype, an integrated feature increment, or a set of fixes from the latest review.
2. Integrate the implementation, run its checks, and give the reviewer the exact build or revision, launch steps, fixtures, test results, changed task IDs, and the previous report. Include what is incomplete and any credentials, hardware, or tooling needed for verification.
3. **Spawn a separate UI/UX and QA agent after each implementation iteration.** The agent must be independent of the iteration's implementation. Reserve an agent slot or let an implementation agent finish before spawning the reviewer. Give the reviewer the full product requirements and rubric below. Ask it to run the app on Windows, inspect the changed code and relevant tests, verify previous fixes, and review the integrated experience. A self-review, a passing unit suite, or a screenshot alone does not substitute for this review.
4. Save the full review under `research/review/iterations/` with its iteration number. Record the report link and scores in the [iteration log](TODO.md#iteration-log). Add a task for every actionable in-scope finding in the [review follow-ups](TODO.md#review-follow-ups). Combine duplicates only when the resulting task retains each reproduction case and acceptance condition. Link verified fixes back to their issue IDs. Record any out-of-scope suggestion and the scope decision in the report.
5. Schedule the next iteration from the remaining dependencies and findings. Prioritize data loss, credential exposure, permissions, wrong-source navigation, broken core workflows, and accessibility blockers. Run independent fixes together, then request a fresh independent review after integration. Keep going until the stop conditions below are met.

### Hands-on verification with Electron MCP

For every iteration, the independent reviewer must connect Electron MCP to the exact Windows build under review and use it to interact with the running Drawbridge workbench. For release sign-off, connect to the packaged app. Start each changed workflow from its normal user entry point and exercise the visible controls with mouse or keyboard input. Use a reader-created forest for real-file workflows and the reported example file when reproducing a user finding.

For example, select text in a Markdown file opened from Explorer, right-click the selection, choose **Add task**, submit a request, and check the resulting edit on disk. For PDF and chat changes, drag across text in the example PDF, highlight it, ask a question, select part of the answer, create a branch, and send a follow-up in that conversation. When persistence is part of acceptance, reopen the forest and check the saved result through the UI.

For each workflow, record the starting state, the actions taken through Electron MCP, the expected result, and what appeared in the app. Automated tests and code inspection provide supporting evidence. Mark a workflow **verified** only after observing its expected behavior. If Electron MCP cannot connect or perform a required interaction, record the blocker, mark the affected workflow **unverified**, and keep its acceptance item open.

## Review coverage

**The independent reviewer also acts as a beta tester.** On every review, launch Drawbridge as a first-time reader and try to accomplish a research task using the cues the app provides. Explore beyond the changed feature and the scripted checks. Look for anything that makes the app feel unfinished or like a demonstration or proof of concept. Examples include a demo tab on first launch, placeholder copy, controls that lead nowhere, and workflows that succeed with sample content but break with the reader’s own files.

Give the reviewer enough time to investigate beyond the changed components. Check each area below against the current build. Mark a feature pending if it has not landed. Mark a workflow unverified if a tool, credential, physical device, or environment prevents the test. Capture the exact blocker and what evidence would close it. Use public or synthetic fixtures for provider tests and keep keys and private materials out of reports.

| Area | What to inspect |
| --- | --- |
| UI/UX | First launch, forest Explorer, selection actions across content types, discoverability of task and chat overlays, drag and resize behavior, accessible status, clear permission and destructive-action prompts, error recovery, visual hierarchy, keyboard and focus flow, and readable side-by-side panels at normal and elevated Windows scaling. Include light, dark, and high-contrast checks where supported. |
| Functionality | Real PDF and scanned-page workflows, exact jump and reopen behavior, notes, same-root chats, nested branch context, settings and search permissions, DeepSeek configuration and a live request, citations and evidence details, mind map and library navigation, `/rasterise`, whole-file Markdown suggestions and individual acceptance, interruption and retry, forest copy, and install and launch on Windows. Run the complete PDF-to-cheatsheet-to-diff workflow before final sign-off. |
| Code quality | Data and UI boundaries, storage schemas and recovery, filesystem containment, credential handling, request authorization, concurrency and stale writes, error paths, readability, targeted regression coverage, and whether another agent can reproduce the build and tests from documented commands. |

Retest prior high-impact defects on every relevant build. Include adverse cases such as unambiguous and ambiguous text anchors, source replacement, failed model calls, hidden or moved chat tabs, manual changes while a diff is pending, an overlapping external file change, and force-closing during a run. The final report must cover all in-scope tasks and any gaps in Windows or provider verification.

## Report and scoring

- For every user-facing experience that appears incomplete or demo-like, record where the reader encountered it, what they expected, and the visible detail or behavior that gave that impression. Deduct from the **UI/UX** score in proportion to its impact, even when the scripted workflow passes. Also deduct from **functionality** when the reader cannot complete the task or use the result. Link each deduction to its finding so the next reviewer can verify the fix.
- Begin with the build or revision, reviewer, date, Windows environment, display scale, commands, fixtures, coverage, and any limitations.
- List each verified success, failure, and unverified workflow with evidence. Use file references, screenshots, short recordings, logs, or test names where they help reproduce the result. Describe the user impact of each issue. Include a thorough list of issues and improvements, including small usability defects and code findings.
- Give each finding a stable ID, severity, affected task or workflow, reproduction steps, expected and observed behavior, evidence, proposed fix, and a check that can verify it. Use **Critical** for likely data, credential, or permission loss or exposure, **High** for blocked or incorrect core workflows, **Medium** for recoverable defects with meaningful impact, and **Low** for minor defects or polish.
- Score **UI/UX**, **functionality**, and **code quality** separately out of 10. Explain each score through observed strengths, deductions, and missing evidence. Apply the same rubric across iterations. A pending or unverified feature cannot earn credit for passing.
- Calculate the **overall score** as the arithmetic mean of the three category scores. Show it to one decimal place and use the unrounded mean for the threshold. Include the prior score when available, regressions, remaining issues, and the highest-value next fixes.

| Score range | Evidence expected |
| --- | --- |
| 0–2 | Little usable behavior or evidence in this category. |
| 3–5 | Partial workflows or significant failures. Major portions remain incomplete or unverified. |
| 6–7 | The core is usable in representative cases. Meaningful defects, friction, or coverage gaps remain. |
| 8–9 | Complete intended workflows with convincing evidence, clear interactions, and maintainable implementation. Deductions have a documented basis. |
| 10 | Exceptional execution across the tested scope, including normal, edge, and recovery cases. The report explains what was inspected. |

## When to stop

Stop only when **the latest independent review scores at least 8/10 overall** and **every in-scope checkbox in `TODO.md` is complete**, including review follow-ups. The report and the backlog must agree about what passed. An unresolved failure, blocker, or missing verification for an in-scope requirement remains an open item. Record the final report, scores, build, and verification links in the iteration log. If progress depends on user input or an external change, record the exact blocker and continue work on other ready tasks while the overall goal remains open.
