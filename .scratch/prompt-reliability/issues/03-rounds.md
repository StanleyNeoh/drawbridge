# 03: Bound PDF requests and preserve hosted answers

Status: resolved
Blocked by: None

## What to build

Help the Model finish with available evidence and keep examples of metadata intact.

## Acceptance criteria

- [x] Expose actual coverage, page count, previous ranges and remaining calls. Prevent equivalent repeated retrievals, preserve the Anchor and finish with a final answer opportunity without the request tool.
- [x] Keep source identifiers unambiguous as windows change. Preserve earlier literal blocks when decoding final hosted metadata. Reject malformed or missing final blocks.

## Answer

Tracked PDF coverage and bounded repeat requests. Unusable expansions fall back to the last usable window. Verified hosted metadata examples and malformed replies.

Implemented in acaa76b and reviewed through f10297f.
