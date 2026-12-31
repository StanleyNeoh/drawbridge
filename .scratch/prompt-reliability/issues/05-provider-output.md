# 05: Enforce compatible output and request limits

Status: resolved
Blocked by: 01, 02, 03

## What to build

Make structured replies reliable and report oversized requests before dispatch.

## Acceptance criteria

- [x] Use supported native strict schemas on compatible OpenAI and OpenRouter requests. Retain compatible fallbacks, hosted output and runtime validation. Test scoped tool schemas and refusal handling.
- [x] Account for instructions, history, source material, media and response headroom. Report actionable oversize failures without silently truncating requested content. Document conservative estimates.

## Answer

Added compatible strict schemas and preflight size estimates with actionable errors. Verified scoped tools, fallback, refusal handling and request limits with fixture transports.

Implemented in 459c02e and reviewed through f10297f.
