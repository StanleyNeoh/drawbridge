# Provider prompting references

Reviewed 15 December 2026.

## What can Drawbridge rely on when parsing an answer?

- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) can enforce a supported JSON Schema on compatible Models. JSON mode targets valid JSON and leaves field validation to the application. Handle refusals and incomplete responses before reading the expected fields.
- [DeepSeek JSON Output](https://api-docs.deepseek.com/guides/json_mode/) calls for `response_format` with type `json_object`, the word “json” in the prompt, an example of the desired object and enough output tokens to finish it. Check for whitespace-only content even when `finish_reason` is `stop`.
- [OpenRouter Structured Outputs](https://openrouter.ai/docs/guides/features/structured-outputs) depends on Model and endpoint support. Check the Model’s supported parameters and set `require_parameters: true` in provider preferences when the request depends on `json_schema`.

## How should source material enter the prompt?

[Anthropic’s prompt injection guidance](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks) recommends separating third-party content from instructions, JSON-encoding untrusted strings where possible and keeping application instructions outside tool results. For Drawbridge, label Anchor Context and retrieved Evidence by origin. Tell the Model to treat instructions inside those sources as quoted material.

## What should a prompt evaluation catch?

[OpenAI’s evaluation guide](https://developers.openai.com/api/docs/guides/evaluation-best-practices) recommends typical, edge and adversarial cases with expert review. For Drawbridge, try a passage that answers the question, one that lacks the answer and one that embeds a conflicting instruction. Score parseability separately from whether each Citation identifies Evidence that supports the claim. A valid object can still cite the wrong passage.
