# Share the portable Forest Store and make cloud services optional

This supersedes the preview-only storage and Local mock restrictions of [ADR 0007](0007-separate-tauri-and-electron-workbenches.md). The legacy Electron release, current workspace and public website remain independently buildable. The user chose migration of existing Forests and Workbench behavior before adding cloud access. Retaining two active Forest formats would split Anchors, Conversation history and recovery logic.

## Open existing Forests

Use the migrated [Forest Store](../../packages/engine/src/store/) and [Workbench](../../packages/engine/src/renderer/) in both the Tauri and Next.js shells. Keep the Store, job coordination, validated operations and Provider capability contracts from Electron. The engine runs locally inside the owning client. Privileged native operations go through narrow Tauri commands. Browser and mobile file access uses an IndexedDB-backed library with a Web Lock per open Forest. Desktop users can also choose a real folder. The native host limits access to the selected directory and coordinates with the Electron lock on that platform. This carries forward the single-owner rule in [ADR 0003](0003-own-forest-sessions-in-the-electron-host.md).

The transferable unit is a ZIP of the complete Forest, including the hidden `.meta` folder and hidden child directories, as in [ADR 0002](0002-store-forest-data-with-source-files.md). The [archive reader](../../packages/engine/src/platform/archives.ts) also imports the initial preview format. Keep that reader for compatibility. Provider keys, application preferences and accounts stay outside a Forest. Opening a local Forest never requires a remote account.

## Enable the cloud independently

[ADR 0009](0009-deploy-clients-and-cloud-separately.md) supersedes the original same-origin deployment. The service runs independently and checks the operator role on every administrator request. It uses SQLite for local development and supports PostgreSQL.

Drawbridge AI is a text Conversation adapter under [ADR 0004](0004-route-provider-operations-through-capability-adapters.md). The transport authenticates with Drawbridge outside the Provider traffic recorder. The server validates the request, enforces budgets, selects the upstream Model and supplies the operator credential. Local mock and personal Provider keys continue to work independently.

## Save revisions explicitly

[ADR 0010](0010-give-each-forest-one-workspace-location.md) supersedes the linked-copy workflow below.

A signed-in user chooses a storage connection and saves a Cloud Forest. New uploads use immutable object keys. Ownership, revision and hosted quota are checked again when changing the database pointer. A stale update fails, leaving the local Forest available for export or a new copy. Opening a cloud revision creates a new local copy. This avoids merging independently edited graphs and makes offline work predictable. Old objects are queued for deletion. Expired paid access stops hosted writes while preserving download and deletion.

Usage sharing starts disabled. A separate, user-reviewed report can include diagnostic action history. Neither mechanism needs an account.
