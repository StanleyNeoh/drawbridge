# Windows verification fixtures

Use this forest for `DB-004` and the Windows workflow checks in `DB-020`, `DB-021`, `DB-024`, `DB-027`, and `DB-031`. Copy [forest](forest/) to a fresh location before opening it in Drawbridge for tests that modify files. The PDFs generated here are synthetic. [Windows desktop backlog](../../../workflow/WORKFLOW.md#task-index)

## Selections

[Expected selections and checksums](expected.json) records one-based page and Markdown line numbers. PDF bounds are `[left, top, right, bottom]` in page points from the top-left of the unrotated page. Normalized bounds divide each coordinate by the corresponding page dimension and survive window resize and PDF zoom.

| File | Selection to save and reopen | Expected result |
| --- | --- | --- |
| `papers/two-columns.pdf`, p. 1 | Select `Keep the source passage in view.` in **Follow-up**. Save another anchor on the same sentence in **Baseline**. | The identical quotes resolve to right and left respectively after zoom, split, and reopen. The preceding sentence and bounds distinguish the two. A quote-only lookup yields two matches. |
| `papers/mixed-scan.pdf`, p. 1 | Select `The median return time was 21 seconds.` in **Summary**. | Ordinary selection and an exact jump to the summary after reopen. |
| `papers/mixed-scan.pdf`, p. 2 | Drag around the bordered **Return time by session** chart and equation. | The saved region contains four observations and the equation yielding 21 seconds. The page has an embedded image and an empty text layer. At each zoom, the region remains inside the same chart border. |
| `notes/reading-drift.md` | Select the identical `Keep the source passage in view.` sentences on lines 9 and 23. Reopen both and render the median formula. | Each selection jumps to its own section. The formula displays the mean of the two middle observations and the example evaluates to 21 seconds. |
| `papers/attention-is-all-you-need-v7.pdf`, p. 1 | Select `based solely on attention mechanisms` in **Abstract**. | One match on PDF page 1. Reopen after navigating to another page and confirm the same highlighted words. |

### Public paper

Download the versioned *Attention Is All You Need* PDF into the ignored fixture path. The fixture audit checks the SHA-256, 15-page count, and abstract selection. [Vaswani et al., arXiv v7](https://arxiv.org/abs/1706.03762v7)

From `desktop/fixtures/windows` in PowerShell, run this command.

```powershell
curl.exe --fail --location --max-time 60 --output forest/papers/attention-is-all-you-need-v7.pdf https://arxiv.org/pdf/1706.03762v7
```

## Fault cases

Run each case in a separate scratch forest. Save the starting anchor or task in the app before changing the file. This creates the corresponding `.meta/` and `.chats/` records when the relevant implementation is ready.

| Case | Replay | Expected result |
| --- | --- | --- |
| `MOVE-01` | Start a chat from the right-column quote in `two-columns.pdf`. Close the app and copy the whole forest, including `.meta/` and `.chats/`, to a new folder named `Forest copy - café`. Open the copy and follow the source link. | The saved chat and original quote open from the copy. The link lands in the right column and resolves inside the new forest. |
| `MOVE-02` | With the same starting chat, move the PDF to `papers/archive/reading drift.pdf` while the app is open. Follow the source link and repeat after reopening. To test ambiguity, start from a fresh copy with the original path and chat. Close the app, move the original, and place an identical copy at a second new path. | With one matching file the original anchor resolves. With two byte-identical candidates and a missing original path, the app reports the ambiguity and preserves the excerpt. |
| `REPLACE-01` | With the same starting chat, close the app and move the original PDF outside the scratch forest. Copy [the replacement](faults/two-columns.replacement.pdf) to `papers/two-columns.pdf`, then reopen the forest. | The replacement has the same repeated phrases and bounds but different bytes. The chat and excerpt survive, its source link is unavailable, and the replacement has no inherited marker. Restore the original bytes and verify the right-column jump. |
| `STALE-01` | In `reading-drift.md`, select the baseline sentence and request `Add that these are paired sessions and report sample sizes.` Use the two proposals in `markdown.staleEdit` in [expected.json](expected.json) with the deterministic provider. While the proposals are pending, manually change the baseline sentence to `The baseline used twelve sessions.` Attempt to accept the first proposal, then accept and undo the reporting proposal. Repeat with the edit saved in an external editor after generation. | The overlapping proposal cannot overwrite the twelve-session sentence. Accepting the disjoint reporting proposal updates only its own paragraph. Undo restores that paragraph while preserving the manual change. |
| `INTERRUPT-01` | Ask `What does the follow-up instruction ask me to record?` from the right-column quote with the delayed mock provider. Once the question is visible and the job is running, normal-close and decline the prompt, then force-close before the answer arrives. Reopen the same forest and retry. In a controlled mock run, also deliver the first attempt's completion after the retry begins. | Declining the close leaves the job running. After force-close the question, anchor, and excerpt reopen as **Interrupted** with **Retry**. A retry uses a new attempt ID, yields one answer, and ignores the superseded result. |

## Windows verification matrix

Measure the app's actual inner viewport in CSS pixels and record the individual reader and chat pane widths. Apply display scaling in Windows before launching the app. Workbench zoom starts at 100%. For each PDF selection run, save at 100% PDF zoom and repeat the jump at 75% and 150%.

| Run | Display and Windows scale | Target inner viewport | Input and checks |
| --- | --- | --- | --- |
| `WIN-100` | 1366 × 768 at 100% | 1160 × 620 | Mouse selection and drag. Open PDF, Markdown, and anchored chat. Move a tab, resize the split, then verify the restart layout and graph navigation. |
| `WIN-NARROW` | 1366 × 768 at 100% | 800 × 600 | Mouse, then keyboard-only. Reach Explorer, each tab, the map targets, Markdown **Add task**, and both proposal controls. Verify focus visibility, layout readability, and escape paths after each panel action. |
| `WIN-125` | 1920 × 1080 at 125% | 1200 × 640 | Keyboard and touchpad. Save each repeated anchor, resize the panel, reopen, and verify the target, focus, and readable text. |
| `WIN-150` | 1920 × 1080 at 150% | 980 × 600 | Mouse and keyboard. Drag and resize Dockview panels, reopen, compare the saved source and region bounds, and run the stale and interrupted cases when available. |
| `WIN-200` | 2560 × 1440 at 200% | 860 × 600 | Keyboard and Narrator. Check the focus order, announced running and failure states, and access to tabs and controls in light, dark, and Windows contrast themes where supported. |

For each run record the Drawbridge revision, Windows edition and build, Electron version, display resolution, Windows scale, device pixel ratio, viewport, input, fixture SHA-256, selection ID, and expected and observed outcomes. Distinguish actual OS scaling from an emulated device pixel ratio. Record blocked app checks with the relevant task ID.

## Fixture audit

### Scanned-page comparison

On 2 December 2026, Windows English OCR processed page 2 of `mixed-scan.pdf` at 1,224 pixels wide. It recovered the prose above and below the chart. It put the four session labels on separate lines from their values and omitted the 20-second bar label. It read the equation as `= (20 s + 22 s) 21 s`, losing the division by two. The reader ships a page-relative rectangle and PNG crop for scanned evidence. The crop keeps the relationship between each bar and label and preserves the equation. The deterministic mock reports its image-reading limitation in the conversation.

From `desktop`, run `.\scripts\compare-scan.ps1` for the Windows OCR transcript and `bun run smoke:reader` for the region selection, note, question, and restart checks. The test drags across the chart and equation at 50% zoom, then reopens page 2 at the saved region.

### Reader and branch regression

The native Electron run on 2 December 2026 restored the right-column highlight on the repeated instruction at 200% PDF zoom. A 496-pixel dock supported horizontal scrolling, and the keyboard-resized group restored at its saved height of 259 pixels. The run also selected the abstract phrase in the pinned public paper and the word `office` in a generated PDF whose embedded character map explicitly encodes the fi ligature.

A question submitted immediately before returning to the PDF completed in the background. The reader retained focus until the test opened the unread conversation. A branch retained its new label and bookmark across restart. The test opened the ancestor path and returned to the exact parent passage.

The Markdown regression inserts a preface above two identical quotations and checks the restored CodeMirror selection against the second occurrence's exact offset. Inserting another copy with identical surrounding text produces the unavailable notice and preserves the saved excerpt. Alt+Enter on `../papers/two-columns.pdf` opens the referenced PDF from the note. These checks run as part of `bun run smoke:reader`.

### PDF fixture regeneration

The audit uses `uv` with Python 3.12 and PyMuPDF. Omit `--require-paper` for an offline run against the checked-in assets.

```powershell
uv run --python 3.12 --with pymupdf==1.27.1 python verify_fixtures.py --require-paper
```

Rebuild the synthetic PDFs and rerun the audit to verify their hashes.

```powershell
uv run --python 3.12 --with reportlab==4.4.10 --with pymupdf==1.27.1 --with pillow==13.0.0 python generate_pdf_fixtures.py
```

The fixture audit passed on 2 December 2026 on Windows 11 26H2 build 26300.10075 x64. Poppler 26.09.0 and PyMuPDF 1.27.1 rendered all four synthetic pages and the upstream selection page. Visual inspection confirmed layout and text legibility. Poppler text extraction independently found two copies of the selected sentence and no text on the scanned page. The Windows app and DPI results belong in the corresponding iteration review.
