# Share the portable Forest Store and make cloud services optional

## Open existing Forests

The Tauri and Next.js shells share the [Forest Store](../../packages/engine/src/store/) and [Workbench](../../packages/engine/src/renderer/). The engine runs inside the owning client. It coordinates jobs, validates requests and applies Provider capabilities. Native operations go through narrow Tauri commands. The device library uses IndexedDB and a Web Lock per open Forest. Desktop users can also open a real folder. The native host limits access to the chosen directory and locks it for the session.

Transfer a Forest as a ZIP including the hidden `.meta` directory and hidden child folders. The [archive reader](../../packages/engine/src/platform/archives.ts) checks the current format under [ADR 0012](0012-require-current-contracts.md). Provider keys, preferences and accounts stay outside a Forest. Local work requires no account.

## Enable the cloud independently

[ADR 0009](0009-deploy-clients-and-cloud-separately.md) defines the service boundary. The service runs independently and checks the operator role on every administrator request. It uses SQLite for local development and supports PostgreSQL.

Drawbridge AI is a text Conversation adapter under [ADR 0004](0004-route-provider-operations-through-capability-adapters.md). The transport authenticates with Drawbridge outside the Provider traffic recorder. The server validates the request, enforces budgets, selects the upstream Model and supplies the operator credential. Local mock and personal Provider keys continue to work independently.

## Keep Git with the Forest

The [local Forest and Git decision](0010-keep-forests-local-and-sync-with-git.md) applies to every client. The Workbench persists edits locally. A user can commit, fetch, merge and push directly to a Git remote. ZIP transfers contain the working files and omit Git history.

Usage sharing starts disabled. A separate, user-reviewed report can include diagnostic action history. Neither mechanism needs an account.
