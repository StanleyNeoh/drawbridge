# Conversation jobs

The Electron main process owns one `ConversationJobs` instance per open forest. A renderer submits a question using the host bridge and receives a chat, question and attempt UUID. The host commits the question and queued attempt through `ForestStore` before it starts the provider. A closed, hidden or moved editor tab can reopen the same chat by UUID while its job runs.

Send and Retry use the current Conversation and its immediate Parent only. A Parent Conversation contributes messages through the Anchor or saved cutoff according to its context setting. A Parent Document can supply Evidence. The same history determines which attachments to validate and what to disclose when the Provider changes. Tools use the immediate Parent.

Conversation Turns handle durable submission and retry. Each Attempt runs as a job, and the answer service handles Provider requests, tool rounds, and citation resolution. The job persists the result and owns cancellation through publication.

Register a Forest Node research strategy in `src/nodes/research.ts`. The strategy defines its Anchor Context and instructions. A document strategy also checks Anchors, retrieves Evidence, and reports the loaded Parent material available to tools.

Register a Conversation tool's name and eligible Forest Node kinds in `src/shared/tool-contracts/policies.ts`. Add its schema and instructions to the shared tool catalog, then register its `ValidatedConversationTool` command in `src/research/tools/index.ts`. The command can further restrict availability based on the loaded Parent. The registry applies saved preferences, gives the Provider the selected schemas, and validates calls again before execution. Commands return a context request, reviewed edit, or Markdown publication for the existing Conversation workflow to persist.

The mock quotes supplied text evidence and reports when it cannot interpret an image. The shared branch and Markdown fixtures reproduce their expected citation and proposed edits. Type `/fail` to exercise timeout handling or `/fail rate-limit`, `/fail invalid-key` or `/fail unavailable` to select a failure. Canceling persists the terminal status before the cancellation call returns. Retrying preserves the question UUID and assigns a new attempt UUID. Late replies check both UUIDs and the saved status.

Run `bun test src/jobs/conversation-attempts.test.ts` from `packages/engine` to verify dispatch ordering, durable cancellation, stale replies, branch ancestry, interruption recovery, deterministic edit ranges and mock evidence.
