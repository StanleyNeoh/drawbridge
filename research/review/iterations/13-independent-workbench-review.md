# Iteration 13 independent beta review

I reviewed the frozen Windows x64 package `Drawbridge-xqg6WR` on 2 December 2026, before any iteration 12 fixes. I launched its executable with a new profile and a loopback debugging port and connected Electron MCP 0.1.0-rc.6 over stdio. The renderer measured 1244 × 821 at device scale 1. My starting point was the original [user review](12-user-workbench-review.md). The previous [independent review](11-workbench-beta.md) scored 8.5.

## Walkthrough

I chose **Open example paper**, opened **Ask about source** without selecting a passage, typed “Where did the rainfall occur?”, and pressed Enter. The text remained a draft and the conversation had zero messages. Clicking **Send question** produced a mock reply. Explorer showed **Returning to a source.pdf**, followed by a separate **Conversations → Chat → Where did the rainfall occur?**. I could return to the document using the source button in the chat.

I opened **Research scope**, **Evidence and search history**, and **Chat details** beside the paper. I also opened the visible model settings, supplied a synthetic credential and clicked **Save model**. The status said “Model saved.” and the key field said “Saved on this device”, while the selected model remained `mock`. No real credential or external service was used.

| Finding | Impact and requested verification |
| --- | --- |
| QA-12-01, QA-12-02 · Medium | Explorer separates my source conversation from its PDF and labels it only “Chat”. The global **Notes and highlights** button is still present. Place whole-source and anchored chats under the source, label them distinctly and expose deletion on the item or passage. Test standalone chats, canceling deletion and reopening a surviving sibling. The baseline deletion confirmation itself was not repeated. |
| QA-12-03 · Medium | Plain Enter left my question unsent. Verify Enter sends one turn and Shift+Enter inserts a line break, including in a reopened chat. |
| QA-12-04 · High | The visible assistant body is a single plain paragraph. The component puts recognized markup in an optional second disclosure; that leaves markup in the primary reading and branch-selection surface. Render formatted Markdown and math in the primary answer. Verify quote, branch and return across formatting boundaries after restart. |
| QA-12-05, QA-12-06 · Medium | The scope summary expands to a select followed by “Source context”, a Wikipedia switch and another permissions disclosure. There is little guidance about which source is in scope. The chat-details checkbox started at y78, Save at y75 and Cancel at y105 within the dialog. Group permissions by purpose; put Save and Cancel on one action row. Check both beside a PDF at a narrow width. |
| QA-12-07, QA-12-08 · Medium | Code inspection found a native marker title carrying the entry label and a selection-change handler that returns immediately on empty selection. The requested content preview and click-away workflow still need native-pointer acceptance. Test a saved highlight and an anchored chat, including dismissal and reopening the original marker. These two findings were not independently reproduced with a pointer in this baseline run. |
| QA-12-09 · High | Saving only a credential from the default settings produces a success message and leaves the local mock selected. Make the active provider explicit on save and in the conversation path. Verify both an actual Flash answer after setup and an intentional return to local mode. |
| **QA-13-01 · Medium · PDF evidence loses word boundaries** | Opening **Evidence and search history** on my whole-source question showed “METHODSReturning to a sourceA short field guide” and “beforerain”. Extraction concatenates PDF text items with an empty separator. Preserve reading boundaries in model excerpts and in the evidence view while retaining original anchor coordinates. Use the shipped guide to verify the words are separated, a wrapped line reads correctly and the citation returns to its exact source span. [Extraction](../../../desktop/src/evidence/research.ts) |

## Scores

| Area | Previous | Current | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 8.4 | 6.4 | The first launch and source chat are usable. Explorer organization, composer behavior, plain answers and the two dense control groups interrupt an ordinary reading session. |
| Functionality | 8.6 | 6.9 | The send button produced a source-linked reply. Enter failed, the key-only setup left the mock active, and the evidence excerpt merged words. |
| Code quality | 8.5 | 7.4 | Source references and provider settings have separate code paths, but formatting duplicates the answer surface and PDF text extraction loses boundary information. |
| Overall | 8.5 | **6.9** | Mean of 6.4, 6.9 and 7.4. |

This is a baseline against newly reported workflows on the same binary. Live inference, physical accessibility, a second Windows machine and a clean Windows installation were outside this run. The earlier report provides prior evidence for persisted branches, highlights and packing. Acceptance of the fixes requires another review of the rebuilt package.
