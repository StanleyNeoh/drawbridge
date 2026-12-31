# Separate the Tauri and Electron workbenches

The legacy Electron workbench remains available as an independent release for existing Forests. The browser and native clients share the React Workbench, with browser storage and Tauri adapters for platform operations. Keep privileged services outside the shared UI.

[ADR 0008](0008-share-the-portable-forest-store.md) supersedes the initial preview format and Local mock restriction. [ADR 0009](0009-deploy-clients-and-cloud-separately.md) supersedes the original three-directory checkout and version names.
