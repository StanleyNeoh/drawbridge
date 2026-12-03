# Shelved tasks

This ledger holds `(shelved)` tasks set aside by the user and `(blocked)` tasks waiting for a prerequisite. See [how to shelve and restore tasks](../sections/deep-work/user/task-shelve.md).

## Wave 5 · Validate and package the release

These tasks are blocked by the prerequisites recorded below.

[Wave 5 candidate and verification evidence](wave-5-release-evidence.md)

- [ ] **DB-050 · Windows UX and accessibility (blocked).** Owner: Worker. Depends on `DB-028`, `DB-037`, and `DB-046`. Test clean launch, keyboard navigation, dragging and resizing, focus restoration, readability beside the PDF, zoom and high DPI, themes, rich chat/math, and error or permission prompts. Inspect the graph on a larger forest for readability and navigation cost. Retest `DB-014` by switching themes with panels open, opening another forest, and restarting. Inspect selections, diffs, graph labels, and focus indicators in both themes. At 800 × 600, use the compact controls by keyboard and confirm each icon has a discoverable action and a usable target.
  - [Recorded evidence](wave-5-release-evidence.md#db-050--windows-ux-and-accessibility)
  - **Next action** — Run the remaining Windows verification matrix when the physical input, display, and accessibility environments are available.
- [ ] **DB-052 · Forest portability (blocked).** Owner: Worker. Depends on `DB-033`, `DB-034`, `DB-036`, and `DB-051`. Copy a populated forest to a different Windows machine. Verify all source and chat links, search, notes, screenshots, and settings after relocation. Verify credentials and machine-specific window state stay outside the copied folder. The user confirmed that a second Windows machine is unavailable.
  - [Recorded evidence](wave-5-release-evidence.md#db-052--forest-portability)
  - **Next action** — Open the exported forest on a second Windows machine and run the portability checks.
- [ ] **DB-053 · Windows package and onboarding (blocked).** Owner: Worker. Depends on `DB-037` and `DB-046`. Produce a reproducible Windows package and test clean installation and launch. Document opening or moving a forest, DeepSeek setup and data flow, scanned PDF support, and recovery. Record the supported Windows configurations.
  - [Recorded evidence](wave-5-release-evidence.md#db-053--windows-package-and-onboarding)
  - **Next action** — Verify package installation and first launch on a clean Windows installation.
- [ ] **DB-054 · Release workflow verification (blocked).** Owner: Worker. Depends on `DB-050`, `DB-051`, `DB-052`, and `DB-053`. Run the complete research workflow on the packaged app with a real paper, a scanned region, live DeepSeek, selected edits, and a reopened forest. Verify coverage against [the product requirements](../CONTEXT.md). When the required checks pass, mark this task `(pending review)` and hand off the exact candidate and evidence for [release sign-off](../sections/deep-work/reviewer/stop-conditions.md#product-release).
  - [Recorded evidence](wave-5-release-evidence.md#db-054--release-workflow-verification)
  - **Next action** — Complete DB-050, DB-052, and DB-053 and submit the required evidence with the release candidate for independent review.
