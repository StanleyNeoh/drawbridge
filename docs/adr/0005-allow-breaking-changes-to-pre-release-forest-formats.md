# Allow breaking changes to pre-release Forest formats

[ADR 0012](0012-require-current-contracts.md) supersedes the pre-release exception and applies the same rule to client and Cloud contracts.

Before removing a field, model or interface, identify all active callers, entry points and persisted data. Update producers, consumers, fixtures, tests and operator guidance together. Preserve the user's original data when rejecting an unsupported version.
