# Iteration 17 · Conversations and blocked tasks

## Status

- Updated 3 December 2026 by WORK.
- Independently reviewed across waves 7 and 8. This is a mixed batch.
- Working-tree base `9fba2e134bd113d8386be19dda1a73a32ecdb870`. The tested archive is `desktop/release/Drawbridge-5xOUW9.zip` with SHA-256 `B0823BDC1C76B2FE92FBDD71984256D8633A97DED27050EFB590679F51326AF4`. Its extracted `Drawbridge.exe` has SHA-256 `E44A7759DFCBA569C1545B6FF252B3A3529AD16BE8028169DF6B0EB83FE9CD61`.
- The product requirements and active criteria define the conversation checks. The active snapshot has `DB-078` and `DB-079` pending review. [Product requirements](../../CONTEXT.md) · [Active tasks](../ACTIVE.md)
- Prior independent report [Iteration 16](../../review/iterations/16-selection-and-context.md#recheck-on-drawbridge-lvwo62).
- Write the report to `workflow/review/iterations/17-conversations-and-blocked-tasks.md`.

## Tasks in this iteration

| Task ID | Owner | Task state at handoff | Acceptance criteria |
| --- | --- | --- | --- |
| DB-078 | WORK | Pending review | Use assistant-ui for the research conversation transcript and composer and Markdown task chat. Verify saved history, rich replies, source and branch navigation, and existing research and editing controls. |
| DB-079 | WORK | Pending review | Move blocked tasks to `work/BLOCKED.md` with their wave, evidence, blocker and next action. Skip them in scheduling and review, then reopen them when their blockers clear. Align the folder structure in both agent guides. Carry out immediate user requests without changing task records. Verify that an eligible batch can advance while release acceptance still requires the remaining checks. |

## Changes completed

- DB-078 added the package and runtime integration in `desktop/package.json`, `desktop/bun.lock`, `desktop/tsconfig.json`, and `desktop/scripts/build.ts`. `desktop/src/workbench/conversation.tsx` replaced `conversation.ts`. The workbench and Markdown task chat use `desktop/src/workbench/assistant-thread.tsx`. The task UI, preview and styling changes are in `desktop/src/markdown/task-thread.tsx`, `index.ts`, `preview.ts`, `markdown.css`, and `desktop/src/workbench/workbench.css`. The chat smoke tests a rejected draft send. Research and writing continue through the forest store and the Electron host.
- DB-079 changed `workflow/WORKFLOW.md` and aligned `AGENTS.md`, `workflow/AGENT-ORCHESTRATOR.md`, and `workflow/AGENT-WORK.md`. The four blocked release tasks now live in `workflow/work/BLOCKED.md`. The handoff includes the following file hashes. [Workflow](../../WORKFLOW.md) · [Blocked tasks](../BLOCKED.md)

  | File | SHA-256 |
  | --- | --- |
  | `AGENTS.md` | `4BDBA93184F4C141653FB32C9543428678E504B0C2E56541412CFBF027978FCA` |
  | `workflow/WORKFLOW.md` | `16F2D3D33C4DF3CB593BFC5FF0ED47B7B0ADEBE13B2BD3D2AD4C5B274D7D87CF` |
  | `workflow/AGENT-ORCHESTRATOR.md` | `10A1B9155327596FED1D4056B78A739199E70C6A8CD55105579E2AFDE1E2C077` |
  | `workflow/AGENT-WORK.md` | `4A4BA0F4E3222A95152234BE95E3CE5DEEBCBAA0FB4D84A1E8D9888C9F0C7949` |
  | `workflow/work/BLOCKED.md` | `71EE0F8D3BAC8E27887F25888E017C6BDDBADD20B25A456A4ECFA5F049886FF6` |

- The archive also includes the packaging and Mind map improvements recorded on the blocked release tasks. The batch task verdicts apply to DB-078 and DB-079.

## Verification evidence

- From `desktop`, `bun run check`, `bun test` (27 passed), and `bun run build` passed. The rebuilt `dist/main.js`, `dist/main.css` and `host-dist/forest-services.cjs` matched the final extraction by SHA-256.
- On Windows 11 Home 26H2 x64 build 26300.10075, `bun scripts/chat-smoke.mjs .\release\Drawbridge-5xOUW9-extracted\Drawbridge.exe` passed at 800 × 600. It covered keyboard submission and multiline input, a restored failed draft, reopened history, Markdown and math, exact formatted passage branching, and branch deletion. The Flash part used a local response fixture. [Chat smoke](../../../desktop/scripts/chat-smoke.mjs)
- `bun run smoke:release .\release\Drawbridge-5xOUW9-extracted\Drawbridge.exe` passed on the same archive with fresh profiles and public and synthetic PDFs. It exercised selecting, noting, asking, branching, rasterising, refining and accepting an edit, canceling a Markdown request, copying the forest, and interruption and retry. The same package also passed the reader and discovery smokes. Live paper, chart and Markdown edit checks are recorded separately on DB-054. [Release smoke](../../../desktop/scripts/release-smoke.mjs) · [Windows fixtures](../../../desktop/fixtures/windows/README.md)
- Verified the four relocated IDs once each and the unchanged release wave content. Seven batch checks covered two pending tasks with a separate blocked list, blocked-only work, an unblocked task returning as open, an awaiting task, integrated check failure, a blocked entry awaiting relocation, and archival. The immediate request exception sits before task registration. All 72 local links and heading references checked before the handoff resolved. `git diff --check` passed. [Batch gate](../../WORKFLOW.md#batch-review)
- DB-050 is blocked on physical Windows display and accessibility checks, DB-052 on second-machine portability, DB-053 on clean Windows installation, and DB-054 on those release prerequisites. Their existing evidence and next actions are in the blocked list. [Blocked release tasks](../BLOCKED.md#wave-5--validate-and-package-the-release)

## Review outcome

- DB-078 verified on the pinned package for both chat surfaces, including draft recovery, saved history, and selective edits.
- DB-079 verified for the blocked ledger move, guide consistency, review gate, and immediate request handling.
- The batch scored 9.2/10 under the current rubric. Release sign-off awaits the checks in the blocked ledger. [Independent report](../../review/iterations/17-conversations-and-blocked-tasks.md#pending-review-tasks) · [Blocked release tasks](../BLOCKED.md)

## New TODOs from latest review

None.
