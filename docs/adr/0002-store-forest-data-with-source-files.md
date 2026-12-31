# Store Forest data with its source files

A user can move or back up a closed Forest by copying its folder. Keep Forest records in `.meta` alongside the source files, use stable IDs and Forest-relative paths for references, and keep credentials and window preferences in the local profile. See [ADR 0005](0005-allow-breaking-changes-to-pre-release-forest-formats.md) for compatibility across pre-release versions.

When Drawbridge opens a supported older format, the Forest Store migrates it to the current format. For example, older Conversation records move to `.meta/conversation/` with their IDs, Turns, and branch relationships preserved. See the [portable data contracts](../../packages/engine/src/shared/README.md) and [Forest Store tests](../../packages/engine/src/store/forest-store.test.ts).
