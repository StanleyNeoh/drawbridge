# Iteration 14 independent review of conversations and passages

I tested the packaged Windows x64 app on 2 December 2026 using Electron MCP 0.1.0-rc.6 over stdio. I began with a new profile in `Drawbridge-H6hxve`, then reopened the same forest in `Drawbridge-aDlPZj`. The fixtures were the bundled *Returning to a source* paper and a Markdown notebook I wrote in the disposable forest. The renderer measured 1244 × 821 at 100% scale and 808 × 621 for the narrow layout check. Playwright supplied native pointer and keyboard gestures on the same loopback target. The [baseline review](13-independent-workbench-review.md) scored 6.9.

## Direct observations

| Checks | Actions and observed results |
| --- | --- |
| QA-12-01, QA-12-03 | From first launch I opened the paper, clicked **Ask about source**, typed a multiline question and pressed Enter. The chat gained one question and one answer. Explorer showed the conversation once, directly under the PDF, with the left tag **source**. Asking about a selection in my Markdown notebook placed its conversation under that file with the **anchored** tag. |
| QA-12-04 | I included a heading, emphasis, a two-item list, inline math and a display equation in a synthetic question echoed by the local model. The primary assistant answer contained a heading, bold text, italic text, two list items and two KaTeX expressions. The original question remained intact above it. |
| QA-13-01 | In the whole-paper answer, **DRAWBRIDGE / READING METHODS** ended on its own line, the title began on the next, and “before” and “rain” remained distinct across the wrap. Clicking the claim-specific citation in **Evidence and search history** returned to page 1 and painted the excerpt beginning at the first source line. |
| QA-12-05 | At 808 × 621 the scope panel occupied 303 CSS pixels beside the paper. Source context, additional files and web permissions occupied distinct sections. Its scrollable width was 288 pixels; all sections fit horizontally. |
| QA-12-06 | The bookmark checkbox appeared at y109, and **Cancel** and **Save** shared an action row at y149. I saved “Rain garden observations” and bookmarked it, then canceled a different label. The saved label and star persisted across restart. The updated dialog exposed a textbox named **Conversation label** in the MCP accessibility snapshot. |
| QA-12-02, QA-12-07 | I saved a PDF note reading “Watch the second rainfall reading.” Moving the pointer over its marker displayed the note in a tooltip. Moving off it dismissed the tooltip. After restart I right-clicked the note in Explorer and chose **Delete note**. The confirmation listed the exact note. **Cancel** retained it. The old global Notes and highlights icon was absent. |
| QA-12-02 keyboard path | I selected text inside a saved Markdown passage and pressed Shift+F10. **Add task** received focus; ArrowDown moved focus to **Delete passage**, and ArrowUp returned it to **Add task**. Escape dismissed the menu. |
| QA-12-09 | From the default local model, entering a synthetic credential and saving changed the selected model to **deepseek-flash**. The status explicitly said “DeepSeek Flash is active.” I restored the local mock before sending another question. |
| Onboarding | The packaged *Getting started.md* describes document nesting, standalone chats, the **source** and **anchored** tags, contextual deletion, hover, Enter to send, Shift+Enter for a newline and branching from formatted text. |

## Additional finding

**QA-14-01 · Low · Explorer badges in the accessibility tree.** The visible tagged conversation rows in `Drawbridge-aDlPZj` exposed only the chat title as their accessible name. Neither the source/anchored distinction nor the bookmarked star had an accessible description. A screen reader user finding the two rows could not identify those states from the control. Supply an accessible description for the existing badges and recheck the accessibility tree with one source chat and one anchored chat.

## Supporting evidence and limits

I retested QA-14-01 on the final packaged executable `Drawbridge-jfeneL`. Opening the same forest through Electron MCP restored both document roots, the saved note and the renamed conversation. Chromium's computed accessibility tree supplied “Anchored conversation.” on **Which field note?** and “Source conversation. Bookmarked.” on **Rain garden observations**. Both titles remained the accessible button names. QA-14-01 passed.

The implementation team's native suites additionally exercised branching across formatted text and exact return after reopen, Shift+Enter, click-away clearing the transient selection while preserving saved markers, deletion from passages and Explorer, and surviving siblings. The lead separately verified authenticated Flash from key-only UI setup and after restart. The scan completed in 1.327 seconds and the public-paper request in 0.945 seconds; the paper citation returned to the selection. Those observations supplement my synthetic settings check. I did not inspect credentials or send a billable request.

I used one Windows installation. Physical display and assistive technology testing, second-machine relocation and clean-OS installation remain open. Their release dependency also remains open.

## Scores

| Area | Iteration 13 | Corrected package | Basis |
| --- | ---: | ---: | --- |
| UI/UX | 6.4 | 8.7 | Source organization, understandable provider status, readable inline replies, narrow scope controls and keyboard actions now support the reading workflow. Computed accessibility descriptions distinguish chat types. Physical assistive technology remains unverified. |
| Functionality | 6.9 | 8.7 | Sending, rendering, source navigation, hover, deletion preview and persisted settings passed. Live provider checks and adverse deletion/branch cases have separate native evidence. Clean-OS and second-machine release testing remain open. |
| Code quality | 7.4 | 8.4 | The primary rich-text path supports stored selections. Readable provider text retains a mapping back to the original PDF. Shared deletion handling and targeted regression checks support these interactions. Accessible tag descriptions required an additional review and correction. |
| Overall | 6.9 | **8.6** | Mean of 8.7, 8.7 and 8.4. |

The iteration 12 findings and QA-13-01 have acceptance evidence across the indicated packages. The score met the rubric in use for this review. The outstanding Windows release checks still gated final sign-off. [Backlog](../../work/ACTIVE.md)
