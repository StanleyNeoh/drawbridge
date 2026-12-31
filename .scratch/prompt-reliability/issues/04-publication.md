# 04: Confirm publication before creating files

Status: resolved
Blocked by: None

## What to build

Review Model-requested file creation before writes and keep link approval distinct.

## Acceptance criteria

- [x] Provide a cancel-safe confirmation for Conversation Markdown creation, OCR and extraction, plus editor extraction. Show destination or title and enough information to distinguish the proposed action.
- [x] Cancellation, denial and stale Attempts cannot publish. Approved requests publish once. Preserve proposal review and automatic read-only tools. Test through production wiring with simulated decisions.

## Answer

Added host confirmation before creating files, with Cancel selected by default and separate link review. Verified denial, late approval, OCR and approved publication using simulated dialogs.

Implemented in 6764243 and reviewed through f10297f.
