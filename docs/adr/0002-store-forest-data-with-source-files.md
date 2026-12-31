# Store Forest data with its source files

A user can move or back up a closed Forest by copying its folder. Keep Forest records in `.meta` alongside the source files, use stable IDs and Forest-relative paths for references, and keep credentials and window preferences in the local profile.

The [portable data contracts](../../packages/engine/src/shared/README.md) define the current format. [ADR 0012](0012-require-current-contracts.md) governs format changes. The [Forest Store tests](../../packages/engine/src/store/forest-store.test.ts) cover rejection of unsupported records and recovery of interrupted writes.
