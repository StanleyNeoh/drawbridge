# Drawbridge product requirements

This file defines product scope and acceptance. Use the [brainstorm](../brainstorm/brainstorm.md) for rationale. An accepted override takes precedence for the behavior it covers.

## Product goal

Drawbridge is a Windows x64 desktop research workspace. Use the [Windows verification matrix](../desktop/fixtures/windows/README.md#windows-verification-matrix) and identify the tested Windows configurations in the evidence.

## Acceptance

- Open a portable forest, read PDFs and Markdown, and take notes.
- Ask about a passage, branch from a passage, and navigate back to the source or parent.
- Create a linked Markdown cheatsheet.
- Refine proposed edits in a Markdown task conversation and accept selected changes.
- Move and reopen the forest with its relationships intact.

## Accepted overrides

- **Explain this** in the passage overlay starts an anchored conversation or branch. It uses the entered text as the first question and attaches the selected passage as context.
- **PDF research context** starts with the full text of the page containing the selection, with `<focus>` marking the selection. The model can request more pages from the same PDF within the allowed scope. The chat retains its original anchor while its citations can point to other passages.
- **Markdown research context** starts with the heading and section around the selection. Long sections can use a bounded excerpt around the focus. The model can request more lines from the same file within the allowed scope.
- **Chat branches** use the ancestor conversation history through each branch point. The selected message keeps its original role and carries the `<focus>` marker. A citation can link to what was said in a message, and a source-backed claim can link directly to the original evidence.
- **Local citations** point to the exact line, sentence, paragraph, or image region used in an answer. Distinct passages in the same source have distinct evidence IDs. Clicking a citation opens or focuses the PDF, Markdown file, or chat, scrolls to the passage, and briefly pulses the highlight. Drawbridge asks DeepSeek to clarify repeated quote matches and shows the saved quote when the exact location remains unavailable.
- **Web research** uses DeepSeek’s hosted search and page-reading tools. Search runs when DeepSeek chooses to use it, without an approval prompt in Drawbridge. Drawbridge takes queries, opened URLs, and web citations from DeepSeek’s API metadata. Web citations link to the original page. A passage quote or section location can be shown when DeepSeek supplies one.
