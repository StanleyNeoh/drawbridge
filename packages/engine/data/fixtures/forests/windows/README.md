# Windows verification fixtures

Use this forest for Windows workflow checks. Copy [forest](forest/) to a fresh location before opening it in Drawbridge for tests that modify files. The PDFs generated here are synthetic.

## Selections

[Expected selections and checksums](expected.json) records one-based page and Markdown line numbers. PDF bounds are `[left, top, right, bottom]` in page points from the top-left of the unrotated page. Normalized bounds divide each coordinate by the corresponding page dimension and survive window resize and PDF zoom.

| File | Selection to save and reopen | Expected result |
| --- | --- | --- |
| `papers/two-columns.pdf`, p. 1 | Select `Keep the source passage in view.` in **Follow-up**. Save another anchor on the same sentence in **Baseline**. | The identical quotes resolve to right and left respectively after zoom, split, and reopen. The preceding sentence and bounds distinguish the two. A quote-only lookup yields two matches. |
| `papers/mixed-scan.pdf`, p. 1 | Select `The median return time was 21 seconds.` in **Summary**. | Ordinary selection and an exact jump to the summary after reopen. |
| `papers/mixed-scan.pdf`, p. 2 | Drag around the bordered **Return time by session** chart and equation. | The saved region contains four observations and the equation yielding 21 seconds. The page has an embedded image and an empty text layer. At each zoom, the region remains inside the same chart border. |
| `notes/reading-drift.md` | Insert an Anchor Tag after each `Keep the source passage in view.` sentence on lines 9 and 23. Reopen both and render the median formula. | Each branch returns to its own tag. The formula displays the mean of the two middle observations and the example evaluates to 21 seconds. |
| `papers/attention-is-all-you-need-v7.pdf`, p. 1 | Select `based solely on attention mechanisms` in **Abstract**. | One match on PDF page 1. Reopen after navigating to another page and confirm the same highlighted words. |

### Public paper

For the optional public-paper case, download *Attention Is All You Need* into the ignored fixture path. Verify its SHA-256 below, confirm that it has 15 pages and check the abstract selection. [Vaswani et al., arXiv v7](https://arxiv.org/abs/1706.03762v7)

From `packages/engine/data/fixtures/forests/windows` in PowerShell, run this command.

```powershell
curl.exe --fail --location --max-time 60 --output forest/papers/attention-is-all-you-need-v7.pdf https://arxiv.org/pdf/1706.03762v7
```

## Fault cases

Run each case in a separate scratch forest. Save the starting anchor or task in the app before changing the file. Check that `.meta/forest.json` has version 2 before continuing.

| Case | Replay | Expected result |
| --- | --- | --- |
| `MOVE-01` | Start a chat from the right-column quote in `two-columns.pdf`. Close the app and copy the whole forest, including `.meta/` and all hidden child folders, to a new folder named `Forest copy - café`. Open the copy and follow the source link. | The saved chat and original quote open from the copy. The link lands in the right column and resolves inside the new forest. |
| `MOVE-02` | With the same starting chat, move the PDF to `papers/archive/reading drift.pdf` while the app is open. Follow the source link and repeat after reopening. To test ambiguity, start from a fresh copy with the original path and chat. Close the app, move the original, and place an identical copy at a second new path. | With one matching file the original anchor resolves. With two byte-identical candidates and a missing original path, the app reports the ambiguity and preserves the excerpt. |
| `REPLACE-01` | With the same starting chat, close the app and move the original PDF outside the scratch forest. Copy [the replacement](faults/two-columns.replacement.pdf) to `papers/two-columns.pdf`, then reopen the forest. | The replacement has the same repeated phrases and bounds but different bytes. The chat and excerpt survive, its source link is unavailable, and the replacement has no inherited marker. Restore the original bytes and verify the right-column jump. |
| `STALE-01` | In `reading-drift.md`, place the cursor after the baseline sentence and request `Add that these are paired sessions and report sample sizes.` Use the two proposals in `markdown.staleEdit` in [expected.json](expected.json) with the deterministic provider. While the proposals are pending, manually change the baseline sentence to `The baseline used twelve sessions.` Attempt to accept the first proposal, then accept and undo the reporting proposal. Repeat with the edit saved in an external editor after generation. | The overlapping proposal cannot overwrite the twelve-session sentence. Accepting the disjoint reporting proposal updates only its own paragraph. Undo restores that paragraph while preserving the manual change. |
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

For each run record the Drawbridge revision, Windows edition and build, WebView2 runtime version or browser version, display resolution, Windows scale, device pixel ratio, viewport, input, fixture SHA-256, selection ID, and expected and observed outcomes. Distinguish actual OS scaling from an emulated device pixel ratio. Record blocked app checks with the relevant task ID.

## Verify the checked-in files

From the repository root, run `bun run test:engine`. The [Forest Store tests](../../../../src/store/forest-store.test.ts) exercise PDF identity and replacement using the two-column documents. The [source context tests](../../../../src/research/context/source-context.test.ts) use the mixed scan. Run `bun run build:app` and `bun run test:ui` to check the shared browser Workbench. Repeat the display and input checks above on Windows.

Compare the SHA-256 of each checked-in PDF with [expected.json](expected.json). Run this in PowerShell from the directory containing this guide.

```powershell
$fixtures = Get-Content -LiteralPath ./expected.json -Raw | ConvertFrom-Json
foreach ($pdf in $fixtures.pdfs) {
    if ($pdf.path -eq 'forest/papers/attention-is-all-you-need-v7.pdf' -and !(Test-Path -LiteralPath $pdf.path)) { continue }
    $actual = Get-FileHash -LiteralPath $pdf.path -Algorithm SHA256
    if ($actual.Hash -ne $pdf.sha256) { throw "Unexpected PDF contents at $($pdf.path)" }
}
```
