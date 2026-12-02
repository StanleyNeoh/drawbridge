# Research provider evaluation

The Windows build defaults to a deterministic local mock. Its purpose is to test what reaches a provider, which evidence IDs return, and how edits, failures and cancellation affect a forest. Select a hosted model in the gear menu to run inference. [Provider transport tests](../../desktop/scripts/model.test.ts) · [Evidence policy tests](../../desktop/src/evidence/research.test.ts)

| Candidate | Setup and data flow | Evidence and quality | Cost and latency |
| --- | --- | --- | --- |
| Local mock | Runs in the desktop host without a key. Web lookup is a separate opt-in operation. | Repeats the selected excerpt, cites its supplied evidence ID, and exercises disjoint edit requests. It reports unavailable image interpretation. | No inference fee. The adapter uses an artificial 350 ms response delay. |
| DeepSeek Flash | Requires a user key. Sends authorized excerpts, branch messages, and selected image crops to DeepSeek. | Supports text and image questions. Fixture transport verifies that only exact, uniquely located claims with known evidence IDs become citation links. The packaged tests below verified one text passage and one chart. | Published uncached input costs $0.15–$0.30 per million tokens and output costs $0.60–$1.20.  |
| DeepSeek V4 Pro | Uses the same Windows-encrypted key and hosted text request path. | Supports text evidence. Drawbridge shows a capability message for an image-only question. No comparative quality result is available. | Published uncached input costs $0.66–$1.32 per million tokens and output costs $1.98–$3.96.  |

Prices were checked on 2 December 2026. Rates vary by time of day and cache status. The application uses a fixed HTTPS endpoint. The model receives request-local evidence IDs, and the host resolves citations to saved locations. [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/) · [DeepSeek image inputs](https://api-docs.deepseek.com/guides/vision/)

## Packaged live results on 2 December 2026

The Windows package Drawbridge-VL6kfl sent two individually authorized requests using Flash, isolated fixture forests and disposable Windows-encrypted profiles. Both received HTTP 200. The provider reported zero cached input tokens. The estimates below use the published off-peak rates at the time of submission. The response omitted the actual charge. [Pricing](https://api-docs.deepseek.com/quick_start/pricing/)

| Source and result | Latency | Input / output tokens | Estimated USD |
| --- | ---: | ---: | ---: |
| Selected chart from page 2 of the synthetic scan. Flash correctly reported the median of 21 seconds and identified the attention mechanism quoted in the question. The chart citation was unverified. | 2.883 s | 333 / 501 | $0.000351 |
| Selected “attention mechanisms” from the public paper. Flash identified attention. Clicking the claim citation under **Evidence and search history** returned to the highlighted passage in the reader. | 1.333 s | 720 / 169 | $0.000209 |

Pro has fixture and capability coverage only. The offline policy suite covers denied evidence, branch scope, permission prompts and invalid citation IDs. [Fixture expectations](../../desktop/fixtures/windows/README.md) · [Opt-in test](../../desktop/scripts/live-deepseek.mjs)

## Retest of the user's key setup

On the iteration 14 candidate `Drawbridge-H6hxve`, the test entered the authorized local credential directly into the settings password field in a disposable profile. Starting with the default local mock, entering the key selected Flash. Saving it, quitting and restarting restored **DeepSeek Flash** in the toolbar. The test used the public *Attention Is All You Need* PDF and sent exactly two requests.

| Turn | Provider response | Elapsed | Input / output tokens |
| --- | --- | ---: | ---: |
| Ask which mechanism the selected passage identifies | HTTP 200, attention identified, claim citation returned to the selected PDF text | 1.327 s | 766 / 186 |
| Press Enter to request a short restatement in the same chat | HTTP 200, attention identified in the follow-up answer | 0.945 s | 781 / 126 |

The setup and both turns used the packaged application and its normal settings and conversation controls. The test captured status, timing and usage only. The packaged release regression separately verified an explicit switch from Flash back to local mock, including an offline retry.
