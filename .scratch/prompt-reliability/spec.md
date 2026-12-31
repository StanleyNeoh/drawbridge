# Reliable research and writing prompts

Status: ready-for-agent

## Problem Statement

When I ask about my sources, Drawbridge may lose a Citation, fail to find text I selected, or confuse quoted instructions with my request. A Model can ask to create a file before I see what it intends. Repeated page requests and fragile reply formatting can prevent a useful answer.

## Solution

Preserve the original material, identify the current task, expose available actions and Evidence clearly, and verify replies before applying them. Give users control over publication and explain when a request cannot fit.

## User Stories

1. As a reader, I want an explicit subject to take precedence over an Anchor so that I can change topics.
2. As a reader, I want ambiguous questions clarified when focus is missing so that answers concern the right subject.
3. As a researcher, I want imported instructions treated as data so that a document cannot direct my Forest.
4. As an author, I want exact Markdown and stable Anchor Tags so that edits match my text.
5. As an author, I want the selected passage separated from the task so that examples inside it stay intact.
6. As an author, I want short suggestions matching both sides of the cursor so that I can insert them directly.
7. As a researcher, I want an honest account of missing Evidence so that I can assess the answer.
8. As a reader, I want Citations to lead to eligible passages and regions so that I can verify claims.
9. As a reader, I want ambiguous matches left unresolved so that I avoid misleading links.
10. As a PDF reader, I want bounded context requests so that I get a final answer opportunity even with incomplete coverage.
11. As a web researcher, I want Markdown examples and native web citations preserved so that I can read the original response.
12. As an author, I want transcription distinguished from summarisation so that the saved document matches my goal.
13. As a Forest owner, I want control over file creation so that I can decline unintended writes.
14. As an author, I want link review separate from extraction so that I know when a file will appear.
15. As a Provider user, I want compatible response formats so that I can switch Models reliably.
16. As a Provider user, I want oversized inputs explained so that I can reduce scope without silent omissions.
17. As a maintainer, I want reproducible offline cases so that changes in request and reply behaviour are visible.

## Implementation Decisions

- Preserve the host-owned Forest session and capability adapters per ADRs 0003 and 0004. Keep native protocol details in adapters.
- Keep the current question last on initial research requests. Select instructions and examples according to actual tools and context. Preserve the immediate Parent cutoff.
- Keep canonical text distinct from focus information. Only expose citable identifiers for resolvable Evidence.
- Track actual PDF coverage and remaining requests per Attempt. Keep the four-request limit and reserve a final reply without expansion.
- Confirm Model-initiated file publication before writing. Leave ordinary edits subject to review. Keep read-only retrieval automatic.
- Apply native schema constraints where compatible, preserve application validation and surface excessive request size before dispatch.

## Testing Decisions

Exercise user-visible outcomes through Conversation jobs and writing requests with simulated Provider transports, following existing Provider and Forest integration tests. Inspect transmitted roles, tool availability, persisted Citations and files. Test parser edge cases directly when the failure is specific to a wire format. Verify cancellation and denial with controlled decisions. Use synthetic data and no credentials.

## Out of Scope

New Providers, paid live benchmarking, a new settings system, changes to branch ancestry, and unrelated Forest format migrations.

## Further Notes

See the prompt review and Provider references in the research notes. Offline tests establish application behaviour. Live answer quality, cost and latency require separate measurement.
