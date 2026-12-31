# Portable forest contract fixture

In `packages/engine/data/fixtures/forests/portable-current`, `readings/growth-strategy.md` is the root of **Compare growth strategies**. Two conversations start from different selections in that file. The first conversation has a branch and a nested branch. Each branch anchor identifies the message in its immediate parent where it starts. The fixture includes follow-ups after those anchors. `cheatsheets/growth.md` links to the nested branch. **Compounding** starts from a standalone chat and contains an interrupted attempt.

The current fixture uses a version 2 manifest and individual version 1 Node records. Its generated indexes rebuild on open. The Store refuses unsupported versions before opening a Forest. See [ADR 0012](../../../../docs/adr/0012-require-current-contracts.md).

The first note anchors to an exact Markdown quote. The second keeps the excerpt and revision of the deliberately missing `readings/withdrawn-draft.pdf`. A carried search approval names that PDF's resource ID. The approval remains visible when the resource is unavailable.

## Portable records

- `.meta/forest.json` holds the forest UUID, resource IDs, tree roots, top-level Explorer entries, and settings. PDF and Markdown resource records in `.meta/pdf/` and `.meta/markdown/` supply their forest-relative paths. Absolute machine paths, credentials, and window layout live outside these records.
- Each resource reference carries a stable UUID and a slash-delimited path relative to the forest. The Node record holds the latest known path. An anchor's stored path can help explain an unavailable link after a move. Source links use the UUID, kind, and revision to check identity. Real path containment, ambiguous duplicate handling, and updating paths after a move belong to `DB-011` and `DB-027`.
- A PDF's saved Anchor Context lives in its `.meta/pdf/<uuid>.json` record as `sourceContext`. Anchored Conversations use the saved whole-PDF mode or the offsets around their Anchor page. Unanchored Conversations start with the whole PDF. The `request_anchor_context` tool changes the page window for a single Turn.
- A conversation's optional `sourceContext` sets the default for branches directly attached to it. Markdown and Image modes are fixed by Node type.
- `.meta/conversation/<uuid>.json` holds one conversation and its ordered turns. An attached conversation stores a `reference` with the parent node's kind and ID and an optional anchor. A root conversation has no `reference`. The `treeId` identifies the library entry and its settings. Each Attempt has its own UUID. Retry preserves the Question and prior Attempts. A saved request includes its Call ID and timestamp. Questions can carry an array of `modelFiles`.
- A saved note is a Markdown file in its parent's child folder. Its `.meta/markdown/<uuid>.json` record holds the note's parent and optional anchor. An anchor can identify a Markdown position, PDF text selection, PDF page region, image region, chat selection, or whole answer. Text ranges use half-open UTF-16 offsets. Revisions identify the exact source bytes or LF-normalized Markdown or message text. Image crops are referenced by ID through `.meta/images/<uuid>.json`.
- A Markdown Parent stores one [Anchor Tag](../../../../docs/DOMAIN.md#markdown-links-and-redirects) per new anchored branch. A cursor has equal start and end offsets and an empty quote. Tags use standard Markdown links relative to the Parent. File Nodes use `[⚓](relative/path.md)<!--drawbridge:file:<uuid>-->` and store `file:<uuid>` as `linkId`. Virtual Nodes use `[⚓](.meta/redirects/<uuid>.json)` from the Forest root and store the Forest-relative `redirectPath`. A missing tag or a saved excerpt with no link offers recovery through Change Anchor. Wikilinks are unsupported.
- A cheatsheet links to a chat with `drawbridge:chat/<uuid>`. The host resolves the chat in the open forest. The cheatsheet remains a regular Markdown resource and can be the root of its own tree.
- An absent tree setting inherits the forest value. The default web mode and other-resource mode are **Ask**. For hosted web tools, Ask requires a per-Attempt opt-in. Retry starts without that permission. Automatic lets the Provider decide when to search or read URLs. Forest-wide Off disables hosted web tools even for Trees with Automatic set. Forest exclusions constrain the maximum scope, and tree exclusions can narrow it. A carried approval covers its stored resource IDs in one tree, including its branches. A one-question approval belongs to the attempt that received it. New cross-resource IDs require new approval under **Ask**. An effective **Deny** setting, a denied request, or an exclusion takes precedence over an approval. Clearing a carried approval restores evaluation against the inherited and overridden settings. `DB-043` implements enforcement.
- Renderer commands address Nodes, Conversations, and Attempts within the host's active Forest session. The host validates request inputs before dispatch. Forest Store verifies source revisions and path containment. The Provider receives authorized messages and Evidence with request-local IDs.

## Streamed answers

While an Attempt runs, `.meta/conversation/<conversation-id>.<question-id>.<attempt-id>.partial` holds the latest cumulative answer as a JSON string. The transcript determines which checkpoint a reader can display. A terminal transcript is authoritative even if interruption leaves its checkpoint on disk. On restart the host folds a running Attempt's last durable text into the interrupted Turn. Copying the entire Forest after the application stops preserves that recovery state.

## Verify the fixture

From `packages/engine`, run `bun test src/shared/forest-contracts.test.ts`. It reopens the current fixture from a new folder with spaces and Unicode in its name, verifies revisions and quote ranges through both branch jumps, checks the exact mock transcript, and exercises Windows path validation. It also checks the synthetic PDF region shape and the provider fixtures for cited answers, two separate edits, timeouts, and aborting a delayed result.

## Register a Provider capability

Define the capability's domain interface in [ProviderAdapters](provider.ts) and expose its implementation in the Provider's capability map. A missing adapter means the capability is unavailable for that model. Register Provider implementations in the [Provider host](../host/services/provider/index.ts). Route calls through the host so account revision checks, switching, and request lifetime apply to every adapter. See [the registered capability test](../../scripts/tests/provider-switch.test.ts).

## Add a DeepSeek chat protocol

Keep wire fields in the protocol adapter. Give `exchangeChat` the endpoint, request body, credential headers, response reader, and a function that returns a `ProviderReply<ChatProviderAnswer>`. The exchange supplies cancellation, HTTP failure handling, and credential-free Conversation snapshots. The host still records the full Provider Traffic exchange. See [the chat exchange](../providers/deepseek/protocol/chat-exchange.ts), [OpenAI-compatible request handling](../providers/deepseek/protocol/requests.ts), and [Messages handling](../providers/deepseek/protocol/messages.ts).

Use `serverEvents` to read streaming UTF-8 and require the protocol's terminal event before returning a completed answer. Incomplete event data at the end of the stream is discarded. Add fixtures for wire encoding, the terminating frame, cancellation, and the normalized result. See [the stream fixtures](../providers/deepseek/protocol/sse.test.ts) and [the HTML event stream standard](https://html.spec.whatwg.org/multipage/server-sent-events.html).

## Register a node kind

Add the kind and its Anchor Context to [Node types](../nodes/types.ts). Register its definition in [Node definitions](../nodes/shared.ts) and its Anchor validation and research behavior in [Node strategies](../nodes/research.ts). Forest tool preferences are saved by Node kind. Existing records without preferences enable each supported tool. Exercise the kind through the normal Conversation and Forest Store entry points. See [Anchor Context tests](../research/context/source-context.test.ts).

## Register a panel

Implement the [ForestPanel lifecycle](../renderer/workbench/forest-panels.ts) in a [panel adapter](../renderer/workbench/panels). Register the factory in `panelFactories` in the [Workbench](../renderer/workbench/forest-workbench.ts). Bind the lifetime to the mounted instance so a read released after disposal cannot change its replacement. Verify the adapter through the mounted Workbench and through native docking. See [the controlled-host registration test](../../../../tests/renderer/workbench-refresh.spec.mjs) and [reader scenarios](../../../../tests/workbench.spec.ts).

## Register a Conversation tool

Register its applicability and typed reply definition in [tool contracts](tool-contracts), then add its command to the [Conversation tool registry](../research/tools/index.ts). The registry selects schemas and commands together from the current Node strategy, available Parent material, and saved preferences. The Provider receives those selected definitions for prompt construction and reply decoding. Exercise the normal Conversation entry point with an injected registry. See [the Conversation integration tests](../jobs/conversation-attempts.test.ts).

## Request limits and structured replies

Drawbridge checks each outgoing Conversation, hosted continuation, clarification, Markdown proposal and writing suggestion before Model dispatch. It estimates one token per two UTF-8 bytes of serialized JSON, including instructions, schema, Evidence, history and message framing. Each inline image costs an estimated 4,096 tokens in place of base64 data. Each Provider Store file reference adds 16,384 tokens. The check reserves the request's explicit output limit or 8,192 tokens for a reply.

The local budgets are 1,000,000 tokens for the catalog GPT-4.1 Models and 128,000 for other remote Models. These conservative defaults can reject requests a Model could handle. Tokenization, image processing, remote file contents, Provider-added prompts and hosted search results can also push an accepted request over a Provider limit. Attachment metadata checks can run first. The check never trims the request. If it fails, narrow the page window, reduce attachments or shorten the document or Conversation.

OpenAI and OpenRouter use strict JSON Schema for the installed GPT-4.1 Models when the selected tools fit the supported subset. Optional edit ranges have separate variants for inclusion and omission. Unsupported schemas and unknown Models fall back to JSON mode. Drawbridge still validates the decoded reply and tool semantics. DeepSeek hosted answers retain Markdown and terminal metadata.

## OpenAI text Conversations

The OpenAI adapter offers GPT-4.1 mini and GPT-4.1 through the normal Provider settings and Conversation host. It sends authorized text Evidence, message references and branch history to `/v1/chat/completions`, requests JSON research replies with streaming usage, and sets `store: false`. It validates the same research/tool schema as DeepSeek. Images and Provider Store attachments are rejected before dispatch until this adapter supports those inputs.

The shared `providers/chat/` modules handle cancellation, timeouts, credential-free snapshots, UTF-8 and SSE decoding, and partial answers. Each adapter owns its wire format, capabilities and response interpretation.

Credentials stay in the device profile. The [vault](../platform/vault.ts) protects personal Provider keys with a non-exportable Web Crypto key in IndexedDB. Traffic and saved snapshots identify the selected Provider and redact credentials.

Official OpenAI documentation checked on 2026-12-07: [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create), [streaming events](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events), [GPT-4.1](https://developers.openai.com/api/docs/models/gpt-4.1), and [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini). These models document text input/output, Chat Completions, streaming and structured output support. No account-specific model access or live credential flow has been verified.

### Anthropic text Conversations

Anthropic uses the shared credential storage, chat exchange and traffic recorder with its own Messages codec. The alpha catalog offers Claude Sonnet 5.5 and Claude Haiku 5.5. Requests send a top-level system prompt and text messages to `https://api.anthropic.com/v1/messages`, with the `2026-10-21` version header. The codec accepts text blocks, ignores thinking in the displayed answer, and requires `message_stop` for streamed completion. Refusals and truncated or invalid structured answers fail explicitly. Partial answer text uses the existing optional fifth callback, so cancellation and retry retain the shared Attempt behavior.

This adapter accepts text context only. Image Evidence and Provider Store attachments fail before dispatch. The profile vault and traffic redaction apply to this adapter.

Official Anthropic documentation checked on 2026-12-07: [Messages API](https://platform.claude.com/docs/en/api/messages/create), [streaming events](https://platform.claude.com/docs/en/build-with-claude/streaming), and [Models overview](https://platform.claude.com/docs/en/models/overview). The automated tests use fixture credentials and mocked HTTP. They do not verify live billing or account-specific Model availability.

## OpenRouter text Conversations

The OpenRouter adapter offers `openai/gpt-4.1-mini` and `openai/gpt-4.1` through the shared Provider settings. Text Evidence, message references and branch history go to `https://openrouter.ai/api/v1/chat/completions`. The codec requests streamed JSON research answers and uses `provider.require_parameters` so routing cannot silently ignore the required response format. It rejects Images and Provider Store attachments before dispatch; the alpha adapter supports text only even when the underlying Model supports more modalities.

The adapter shares encrypted device-local credential storage, request cancellation, partial answers and traffic redaction with the other Providers. HTTP 408 maps to timeout; a 403 with moderation metadata maps to content-filter, and other 403s map to unavailable. HTTP 402 (insufficient credits) remains unavailable under the existing persisted failure vocabulary. HTTP-200 error payloads and choice errors fail, including after partial streaming output. The stream accepts OpenRouter heartbeat comments and repeated final usage frames but requires the final `[DONE]` frame.

Official documentation checked on 2026-12-07: [Chat Completions](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request), [streaming](https://openrouter.ai/docs/api_reference/streaming), [errors](https://openrouter.ai/docs/api_reference/errors-and-debugging), [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection), [GPT-4.1 mini](https://openrouter.ai/openai/gpt-4.1-mini) and [GPT-4.1](https://openrouter.ai/openai/gpt-4.1). An unauthenticated check of the [public Models API](https://openrouter.ai/api/v1/models) confirmed both catalog Models advertise text input/output, `response_format` and `structured_outputs`. No authorized key was available, so paid requests, account-specific access and billing cancellation were not tested.
