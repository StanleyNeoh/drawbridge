# Require current client and Cloud contracts

The Workbench, Cloud service, console and landing site can change together. Supporting several meanings for a purchase, an AI permission or a saved record makes the result depend on which client sent it. Keep one representation for each contract. Remove retired readers, writers, aliases and conversion jobs when the format changes.

This supersedes the format exceptions in [ADR 0005](0005-allow-breaking-changes-to-pre-release-forest-formats.md), [ADR 0008](0008-share-the-portable-forest-store.md), [ADR 0009](0009-deploy-clients-and-cloud-separately.md) and [ADR 0011](0011-separate-group-access-from-purchases.md).

## Forests and profiles

- A portable Forest has a version 2 manifest. Its resource entries name the kind and UUID of each separate version 1 Node record. The manifest, Nodes and derived indexes have independent versions.
- Check a readable manifest before writing or replaying a journal. Refuse unsupported versions, including when a current backup exists. Plain source folders can become Forests. Unmarked saved records require recovery before opening.
- Recover interrupted writes and damaged files using current journals and backups. Preserve damaged bytes. Rebuild derived indexes from authoritative data. Never infer a missing Parent or invent a Provider Call.
- Only the active app profile supplies local preferences and keys. Use a current browser or WebView. Keep current platform-specific storage, file locking and transport support.

## Cloud and releases

Initialize schema version 4 in a fresh SQLite file or an empty dedicated PostgreSQL schema. Existing databases must carry the current schema marker. Never erase or convert a rejected installation. Keep the matching deployment, key, database and objects available for recovery. Reconcile external billing separately.

Update the shared Cloud contract in both repositories together. Clients use email confirmation and approval status, effective AI access and pricing plan IDs. Local files and Git are independent of the Cloud contract. The public site reads published pricing plans and GitHub release metadata. The release archive remains available for users who need a particular version. A past download does not imply support for that build on the current service.
