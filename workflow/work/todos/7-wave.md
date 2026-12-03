# Wave 7 · Adopt assistant-ui for conversations

- [x] **DB-078 · Render conversations with assistant-ui.** Owner: WORK. Depends on the existing forest chat store and provider workflow. Used assistant-ui for the transcript and composer in research conversations and Markdown task chat. Verified saved history, rich replies, source and branch navigation, and the original research and editing controls.
  - From `desktop`, `bun run check`, `bun test` (27 passed), and `bun run build` passed.
  - `bun scripts/launch.ts --smoke`, `bun scripts/launch.ts --reader-smoke`, and `bun src/evidence/smoke.mjs` passed on Windows. Checks covered Markdown edit acceptance and undo, saved passage navigation, research scope and approval, and PDF citation jumps.
  - Chat and packaged release smokes passed on `Drawbridge-bDMXtg` and again on the final extraction `Drawbridge-5xOUW9`. Checks covered draft restoration after a rejected send, reopened conversations, formatted branches and math, Markdown refinement and cancellation, and retry after an interrupted reply. The original release smoke rerun passed in isolation after a forest chooser timeout during concurrent runs.
  - Both assistant-ui surfaces passed live checks for a cited reply and a selectively accepted Markdown edit. [Live verification](../../../desktop/scripts/live-deepseek.mjs) · [Implementation record](../iterations/17-conversations-and-blocked-tasks.md)
  - **Independent verdict** verified in [Iteration 17](../../review/iterations/17-conversations-and-blocked-tasks.md#pending-review-tasks).
