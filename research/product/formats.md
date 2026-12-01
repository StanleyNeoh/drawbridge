# OCR and future resource formats

## DB-090 · Scanned PDF pages

On a scanned page in a writable Windows project, **Recognize page on this PC** renders that page to a PNG in memory and sends it to Windows OCR through the extension host. The helper uses Windows PowerShell and an installed Windows recognition language. The longest raster edge is at most 2,400 pixels. The helper has a 45-second deadline. A reader can continue to another page during recognition. [Windows OCR engine](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine)

Recognized words appear as a selectable overlay. The status line identifies Windows OCR and its language. The PDF digest, page index, engine format, language, word boxes and extraction identifier travel in the project. The saved text remains authoritative for that extraction. An OCR annotation or question points to that identifier and its exact text offsets. An anchor on native PDF text follows the original text layer. A mismatched extraction shows an unavailable passage. The temporary PNG is discarded. Choosing a hosted answer or a web search remains a separate operation.

| Observation on Windows build 26300, English (UK) | Result |
| --- | --- |
| Local PowerShell helper, 600 × 160 printed test image | All three fresh processes recognized **BRIDGE SCAN**. End-to-end helper times were 739, 667 and 702 ms, including process startup. |
| Mixed-page fixture, scanned plate from a 27 × 9 embedded bitmap | The plate says **SCAN**. Windows OCR returned **SCHN**. The saved quote preserves what was recognized, so a reader can compare it with the original page. |
| Headless Edge and production reader | Selected the recognized word, saved a note, changed zoom and reloaded. The note reopened on the word. A question started from the same OCR selection and its source jump returned to the highlight. |

Run the browser suite with `DRAWBRIDGE_TEST_WINDOWS_OCR=1` to repeat the recognition check on a Windows machine with an OCR language installed. The deterministic unit tests cover missing results, image limits, extraction identity, quote checks and read-only behavior on any supported development host. [Verification script](../../test/ocr-browser.cjs) · [Unit fixtures](../../test/ocr.test.cjs)

Recognition quality still needs measurements on real technical scans, multiple languages, rotations, tables and low-resolution figures. The measured helper timings cover one small image on one machine. Windows OCR avoids a bundled model download. Tesseract.js would provide a cross-platform candidate with its own worker, language data and reading-order validation. [Tesseract.js PDF guidance](https://github.com/naptha/tesseract.js/blob/master/docs/faq.md)

## DB-092 · Additional resource formats

The brainstorm identifies selectable PDFs and scanned PDFs as the two requested inputs and leaves the next resource format open. It provides no observed demand for EPUB, Markdown, HTML, or another candidate. Keep DB-092 open until the pilot records research tasks that could not start from a supported resource. Record the format, frequency, selection or citation that the reader needed, and whether conversion to a PDF preserved it. Choose the first additional adapter from those observations. [Original scope](../../brainstorm/brainstorm.md) · [Pilot gates](README.md)

The existing PDF reader identifies a resource version by its bytes and an extraction by its own identifier. Evaluate a candidate against the same contracts for exact text, location, readable content after reopening, and navigation after a project move. A useful new format may require its own location selector; a page index is specific to paginated documents.
