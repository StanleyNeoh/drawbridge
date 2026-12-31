# 02: Preserve focused text and citation eligibility

Status: resolved
Blocked by: None

## What to build

Allow exact edits and citations even with markup, emoji or repeated text. Identify context-only images.

## Acceptance criteria

- [x] Send lossless text with unambiguous focus information for Markdown, PDF and Conversation material across Providers. Preserve existing Anchor Tags.
- [x] Only eligible image references can become Citations. Keep usable answers when a context-only source is cited. Test selected regions, whole Images and scanned pages.

## Answer

Sent canonical text and UTF-16 focus separately. Kept whole Images and scanned pages as context only. Verified Citation resolution, exact edits, extraction and Anchor Tag preservation.

Implemented in 8d37b3c and reviewed through f10297f.
