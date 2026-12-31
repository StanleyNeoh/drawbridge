# Give each Forest one workspace location

This supersedes the local copy and update workflow in [ADR 0008](0008-share-the-portable-forest-store.md#save-revisions-explicitly). A local folder linked to a remote revision left users unsure which edits another device would see. Each Forest now has one place to save.

A **Local Forest** belongs to a disk folder or the library on this device. A **Remote Forest** belongs to one account and storage connection on Drawbridge Cloud, personal S3 or personal Google Drive. The session carries the **Workspace location**. The service derives the remote location from the project's storage connection. The portable archive carries no credentials, account binding or destination. Opening a local folder always means local editing, including folders previously linked to a cloud copy.

The shared Workbench opens a Remote Forest in memory and commits edits back to the same project with a revision check. Local storage never receives a second editable Forest as a side effect of opening a remote one. A stale save preserves the newer revision and offers a local clone to rescue edits. There is no background synchronization between locations.

**Clone** is an explicit, one-time transfer. Give the destination a fresh Forest ID, preserve the node IDs and their relationships, and keep the source as it was. A new remote clone starts at revision 1. Later edits, deletion and access changes apply independently.
