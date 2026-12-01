# Product decisions and verification

The extension team owns implementation choices. The product owner signs off audience, release scope and pilot gates. Revisit one decision at a time, record its observed result, and carry unresolved questions into the delivery backlog. [Original requirements](../../brainstorm/brainstorm.md) · [Delivery backlog](TODO.md)

## D8 · Search permissions

The pilot uses separate controls for local PDF evidence, external web queries and hosted generation. Project settings are portable. A tree can override its project's setting. Child conversations use their root's settings, including subsequent changes. The chat composer lets readers request other PDFs or a web query for a particular question. Ordinary project navigation and saved-chat search stay local.

| Check, in order | Decision | Verification |
| --- | --- | --- |
| Candidate PDF | Use a regular PDF inside the canonical project root. Apply the project exclusion list before reading its text, ranking it or sending its excerpt. A checked folder excludes descendants, including future additions. Store relative rules across moves of the whole project. | Check sibling names with a shared prefix, nested exclusions, case on Windows and a junction outside the root. |
| Active question | An explicit decline blocks other PDFs for that question across retries. A fresh question starts without a one-question decision. | Give a project grant after declining and retry the original question. |
| Effective PDF mode | Use the tree override if present, otherwise the project value. The default is **Ask**. **Block** overrides a carried grant or one-question allowance. **Allow** permits eligible documents. | Change a child tree's root setting while a request is pending. Clear the override to see the project value again. |
| Ask for other PDFs | In **Ask**, honor a one-question allowance or a root's carried grant. Otherwise offer **Decline**, **Allow for this question** or **Allow for this question and future questions in this tree**. Dismissing the picker skips that search. | Confirm carry reaches descendants and leaves unrelated roots at Ask. |
| Revoke carried permission | Remove that grant from the root. Report the remaining effective setting. For example, an inherited project **Allow** still authorizes future eligible PDFs. | Revoke with project **Ask** and **Allow**, then begin a new question. |
| Web query | Use **Ask**, **Automatic** or **Block** at project or tree scope. **Ask** shows the proposed text in an editable native prompt for each request. Enter authorizes its exact text, including intentional whitespace. Escape declines. **Automatic** sends the query provided for the question. | Intercept the exact JSON request, try different queries, and change permissions during a prompt or request. |
| Hosted generation | Selecting DeepSeek in the composer authorizes the displayed question context. A stored key, another tree's selection or an automatic web setting alone cannot initiate a hosted answer. | Inspect outbound operations with an empty composer, the simulator, and explicit DeepSeek selection. |

Allowing once and carrying a grant address different reading patterns. A repeated prompt for each page would add friction during research. A project-wide grant would include unrelated conversations. Readers can inspect both the inherited setting and the carried grant under **Drawbridge: Conversation Tree Search Settings**.

## D3 · Closing the window

The development build adopts durable recovery. It saves the accepted question and attempt first, displays **Running**, and offers **Cancel answer** during generation. Closing a chat leaves the host running. Host shutdown requests cancellation where possible. On reopening, an abandoned attempt becomes **Interrupted** and **Retry** creates another attempt on the same question. Partial streamed text is transient. A host failure may occur before a remote service receives cancellation. The backend comparison must measure actual usage separately.

VS Code's stable extension API offers no per-request veto of window closure. Users can choose VS Code's own window-close confirmation independently. Verify the adopted behavior by terminating the writer during an accepted question and recovering it with a fresh host. [VS Code shutdown feature request](https://github.com/microsoft/vscode/issues/314431) · [Regression fixtures](../../test/README.md)

## D5 · Web provider

Use DeepSeek's standalone Search API with the user's existing DeepSeek credential. It accepts a single exact query, supports an explicit result count, and returns original destination URLs. Drawbridge requests five results without page contents. This keeps query approval in the extension. The provider also offers model-initiated web tools, which execute searches on its servers. The pilot needs to approve and record the actual query before transmission. On 2 December 2026, DeepSeek listed **US$0.75 per 1,000 successful standalone searches** with a nonempty result. [DeepSeek Search request, retention fields and pricing](https://api-docs.deepseek.com/guides/search/)

The provider receives the approved query, the account credential in the authorization header and ordinary network metadata. Search responses may contain third-party content. The pilot retains the executed query and source URLs locally and uses bounded snippets as transient model context. Storing acquired pages, result summaries or a reusable search index requires a further rights review. The provider's platform terms refer to its privacy policy and require downstream applications to disclose how they process user information. A provider-specific retention period for search queries remains unverified. A live public-query check with a funded test account is still required. [DeepSeek Open Platform Terms](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html) · [Privacy policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html)

## Remaining decision register

| Decision | Current working choice and alternative | Risk and next evidence |
| --- | --- | --- |
| D1 · Windows support | The tested pilot configuration is Windows 11 x64 with desktop VS Code 1.148.0. The packaged extension opened a public paper and supported passage questions, branching and return navigation in a clean profile. | Verify portability on a second Windows machine. ARM64 and additional workspace types need separate validation. |
| D2 · Placement | Keep independently draggable editor tabs available. Compare the native side bar and lower panel with the same chat. | Observe discoverability, width, focus and restoration with readers before selecting the launch default. |
| D4 · Generation | Offer opt-in DeepSeek BYOK and the local deterministic development simulator. Local inference remains an evaluation candidate. | Compare grounded accuracy, data transfer, cost and setup with the public corpus and declared hardware. |
| D6 · Ownership and anchors | Use a single writer, stable relative source identity and content digests. Show ambiguous source moves as unavailable until resolved. | Exercise simultaneous Windows hosts, identical PDFs, multi-column anchors and portability to another machine. |
| D7 · Partial output and editing | Persist completed answers. Keep a recoverable question after incomplete generation. Use an opening question until a title is available and give manual edits priority. | Verify recovery, late title delivery and independent deletion of annotations against their acceptance fixtures. |
