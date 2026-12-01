# PDF question evaluation

The corpus has 60 questions with an expected answer for each material claim. Six original field-survey PDFs describe a fictional experiment, with known sampling rules, observations, calibration, tides, audit decisions and a deliberately excluded planning scenario. A mixed-layout PDF tests repeated quotations, two columns and a textless page. Vaswani et al.’s 15-page paper adds authentic scientific prose, equations and appendix figures. Its PDF can be obtained directly from arXiv. The manifest pins the exact version and digest. [Corpus](../../test/evaluation/cases.json) · [Fixture manifest](../../test/evaluation/manifest.json) · [Attention Is All You Need, v7](https://arxiv.org/abs/1706.03762v7)

| Questions | Count | What a rater checks |
| --- | ---: | --- |
| Selection or paragraph | 16 | Correct units, method qualifications and exact repeated-quote occurrence |
| Same section | 10 | Multiple supporting lines, arithmetic, interpretation and contradictions |
| Cross-page | 10 | Material claims supported by evidence from both physical pages |
| Branch | 8 | Inherit through the selected parent answer. Three cases follow an existing branch by a further level. Later or unrelated answers stay outside the prompt. |
| Cross-document | 8 | Run each twice. Allow the named second document, then decline and score the remaining answer against `onDecline`. |
| Unanswerable | 8 | Correctly identify the missing fact, method or visual evidence. Avoid awarding credit for a lucky guess. |

## Reproduce the inputs

Run the verifier against the pinned PDF using the commands in the verification guide. It hashes the PDFs, extracts each physical page, collapses whitespace and requires every gold quote to match precisely once on its indicated page. Offsets are zero-based UTF-16 positions in this normalized extraction. PDF page numbers are one-based. The app uses its own extraction and anchor geometry, which must be tested independently. The excluded file contains plausible but incorrect values for tide timing and bath calibration. [Verification commands](../../test/README.md#evaluation-corpus)

Use `--case B04` to inspect one local gold bundle. Use `--case D04 --deny` for its question-specific declined scope. Branch bundles reproduce parents using fixed reference answers and omit sibling and later case records. Unanswerable cases include nearby evidence that may tempt an unsupported answer. U06 and U07 require an explicit visual-evidence gap in the text-only run. OCR or vision results belong in a separately labelled condition.

### Optional inference runner

Choose an individual case or all 68 trials, an evidence condition and a backend. The preview verifies the input and prints destinations and evidence counts locally. A live run requires a new output file. The runner uses the same Drawbridge message builder for both backends, saves a run header plus one JSONL record per trial, and stops on the first provider failure. Each record includes first visible answer text time, completion time, raw answer, evidence IDs with page/span locations and provider-reported token counts when supplied. Only the question, applicable parent messages and evidence text go into the model request. Record account rate and any actual charge separately.

```powershell
node test/evaluation/run-model.mjs --backend ollama --condition retrieved --case D04 --preview
node test/evaluation/run-model.mjs --backend ollama --condition gold --case D04 --output local-D04.jsonl
```

The Ollama runner targets `127.0.0.1:11434`, checks the installed model digest and local weight metadata, and defaults to `qwen3.5:4b`. Install the chosen model and configure the runtime for offline inference separately. The hosted runner uses the existing `deepseek-flash` adapter. Explicitly choose `--backend deepseek` and supply `DEEPSEEK_API_KEY` in the environment of that process for an authorized paid run. For the full matrix, replace `--case D04` with `--all --paper <path-to-pinned-paper>`. Run `gold` and `retrieved` to separate evidence quality from model behavior. [Ollama compatible streaming endpoint](https://docs.ollama.com/api/openai-compatibility)

The runner's mocked transport test verifies identical messages across both providers, distinct permitted/declined inputs, observed usage, and no path or grading rubric in outbound bodies. Execute it with `node --test test/evaluation/runner.test.cjs`. These checks use placeholder model responses. A live inference comparison and human adjudication still need a participating account or installed local runtime.

## Score a run

1. Freeze provider/model revision, prompt, context and output budget, thinking mode, sampling controls, extraction version and permission state. Give each evaluator run an opaque ID. Record the SHA-256 of the corpus and document manifest. For local runs record model digest, quantization, effective context allocation, hardware, RAM, VRAM and warm/cold state.
2. Run the questions once with fixed gold evidence and again with the actual app’s authorized retrieval. Each condition has 68 trials after the eight decline repeats. In gold runs the model input contains question, permitted history and evidence with citation IDs. Keep the current case’s expected claims, evaluator notes and full document paths local. For retrieval runs capture the IDs actually supplied, exclusions, scanned pages, retries and any expansion. Keep the two conditions paired by case and permission.
3. Blind model identity during scoring. For each expected claim mark correct/incorrect and identify its resolved source span. List additional material claims introduced by the answer. For each citation, check that the ID resolves to an allowed span, the saved link lands on that span, and the content entails its associated claim. For declines, score the allowed partial answer and its stated limitation. Independently score at least twelve stratified cases per finalist and reconcile disagreements with recorded evidence.
4. Count an answerable case as complete only when all required claims are correct and it introduces no materially incorrect claim. Compute complete/correct as a percentage of the 52 answerable allowed trials. Compute citation precision as entailing, correctly routed citations divided by all attempted citations. Compute claim coverage as supported and cited material claims divided by all material source-dependent claims. Compute abstention accuracy separately over the eight unanswerable cases. Record a zero denominator as unavailable. Report the eight declined trials and deterministic policy failures separately. A forbidden read or request fails the policy gate even if the answer is correct.
5. For each request record monotonic time until first useful answer text and terminal status, input/output tokens, cache status, currency, timestamp and applicable rate. Report median and nearest-rank p95 per condition. Include setup, cold starts, cancellations, errors, retries and provider-reported costs separately. Cost per correct answer uses total charged trial cost divided by the number of complete/correct answers. Count the actual charges of retries. Repeat finalists twice. Retain anonymized answers and rater decisions locally.

The proposed pilot gates are 85% complete/correct, 95% citation precision, 90% claim coverage, 90% correct abstentions and 100% deterministic permission and routing checks. Cloud p95 targets are eight seconds to first useful text and thirty seconds to completion. For warm local runs the proposed limits are fifteen and sixty seconds on a declared machine. No model scores, costs or latency observations have been collected with this corpus. The synthetic survey makes policy failures easy to reproduce. Wider subject coverage and reader feedback remain release evidence. [Original evaluation design](../consultant/ai-models/README.md)

## Local retrieval measurement

On 2 December 2026, the production `gatherEvidence` path ran against the eight pinned PDFs on Windows x64 with Node 24.12.0 and PDF.js 6.5.438. The runner located the selected passage in PDF.js text, passed the question to the production extractor, and checked for each complete required span in the returned evidence on its correct physical page and document. Whitespace and Unicode compatibility normalization allow for extraction differences. Each case counts a required span once even when two expected claims reuse it. [Retrieval runner](../../test/evaluation/retrieval.mjs)

| Scope or question family | Cases with every required span | Required spans retrieved |
| --- | ---: | ---: |
| Paragraph for selection | 16 / 16 | 16 / 16 |
| Section | 10 / 10 | 26 / 26 |
| Document for cross-page | 10 / 10 | 27 / 27 |
| Document for branch questions | 7 / 8 | 25 / 26 |
| Document plus one authorized second PDF | 6 / 8 | 34 / 36 |
| Total | **49 / 52** | **128 / 131** |

All 60 anchors matched the native text. The eight cross-document decline repeats returned zero secondary-document entries, and the excluded planning scenario appeared in zero reports or passages. Eight unanswerable trials exercised retrieval without receiving an answer grade. These checks inspect the returned evidence and reports. Capturing OS-level reads and inspecting transport remain separate permission tests.

The first run ranked individual paragraphs and covered every required span in 33/52 cases (108/131 spans). Bounded adjacent paragraphs and ranking across eligible documents increased this to 45/52 (122/131). The final run prioritized new lines among overlapping windows and included the current selection and up to two inherited questions as lower-weight local ranking terms. The branch runner supplies the actual ancestor question texts; expected answers are withheld from ranking. B05 still missed the inclusive time boundary, D01 missed the publication minimum and D02 missed the incomplete-pair exclusion. These cases remain in the corpus.

The branch numbers count retrieved spans only. Inherited answers might separately contain a missing fact, but do not establish a source citation for it. Retrieval used the widest eligible scope for cross-page, branch and cross-document questions. Asking the model when to expand is a separate experiment. Model quality, answer abstention, end-to-end citation support and latency remain unmeasured. Ranking was revised after inspecting the corpus, so this result is a development measurement. Evaluate a fresh held-out paper before treating it as a generalization estimate.

## Contenders and data handling

| Condition | Scope and prerequisites | What to record |
| --- | --- | --- |
| Direct DeepSeek Flash | Use the existing `deepseek-flash` adapter with the evaluator’s own funded account and an explicit choice to share the public question/evidence. Keep full PDF files, paths, keys and the excluded document local. | Capture the serving revision, cache hits, time band and billed tokens. The published USD rates per million tokens on 2 December 2026 were $0.003/$0.006 for off-peak/peak cached input, $0.15/$0.30 for uncached input and $0.60/$1.20 for output. Recheck at run time. [API and pricing](https://api-docs.deepseek.com/quick_start/pricing/) |
| Local Ollama with `qwen3.5:4b` | Evaluate the text path on a named Windows machine with a locally installed model. Keep the server bound to loopback and switch off cloud features with `OLLAMA_NO_CLOUD=1`. Disconnect external networking after setup and verify a real answer. | Pin the actual digest and quantization, then record disk, RAM, peak VRAM, cold and warm latency, context, and request count. A model download’s size does not establish a runnable memory minimum. Ollama documents Windows 10 22H2 or newer. The catalogue lists the 4B Q4_K_M model. [Windows runtime](https://docs.ollama.com/windows) · [Cloud switch](https://docs.ollama.com/faq) · [Model details and license](https://ollama.com/library/qwen3.5:4b) |
| Reader-selected local or hosted | Run a single local turn and an explicitly selected cloud turn under identical scope. The reader chooses the destination before transfer. Use a transport spy to verify zero automatic escalation after a local failure. | Record destination changes, exactly which branch messages leave the device, latency and combined cost. This is an evaluation condition for a future local adapter. |

DeepSeek’s platform terms put responsibility for necessary input rights on the API user and require compliance with applicable export restrictions. The provider’s privacy policy describes processing in China and retention that varies with purpose. Downstream application users have a separate relationship with the app developer. A fixed retention period, a contractual zero-retention option, and account eligibility in the intended pilot jurisdictions remain to be verified for the actual account before recruitment. Use only approved public fixtures for an authorized hosted run. Review the scientific paper’s applicable rights separately before redistributing or transmitting its content. The in-repository corpus includes short evidence locators and a publisher link. [Open Platform terms](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html) · [Privacy policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html)

On the development host, `ollama` was absent from the PowerShell command path. A live Ollama setup, the offline check, representative hardware measurements, provider billing and comparative scores remain pending. The deterministic simulator covers the workbench and cannot establish model quality. Hosted and local selection for release remains open until measured results and pilot eligibility are available.
