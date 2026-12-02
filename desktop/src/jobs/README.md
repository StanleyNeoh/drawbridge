# Host jobs and the deterministic provider

The Electron main process owns one `ForestJobs` instance per open forest. A renderer submits a question using the host bridge and receives a chat, question and attempt UUID. The host commits the question and queued attempt through `ForestStore` before it starts the provider. A closed, hidden or moved editor tab can reopen the same chat by UUID while its job runs.

Each provider receives an ordered conversation, request-local evidence IDs and an abort signal. The host resolves forest resources and screenshot UUIDs. Filesystem access belongs to the store. The mock runs locally without credentials or network access. A future live adapter must keep credential lookup and network transport in the trusted host. The provider interface exposes neither to the renderer.

The mock quotes supplied text evidence and reports when it cannot interpret an image. The shared branch and Markdown fixtures reproduce their expected citation and proposed edits. Type `/fail` to exercise timeout handling or `/fail rate-limit`, `/fail invalid-key` or `/fail unavailable` to select a failure. Canceling persists the terminal status before the cancellation call returns. Retrying preserves the question UUID and assigns a new attempt UUID. Late replies check both UUIDs and the saved status.

Run `bun test src/jobs` from `desktop` to verify dispatch ordering, durable cancellation, stale replies, branch ancestry, interruption recovery, deterministic edit ranges and mock evidence.
