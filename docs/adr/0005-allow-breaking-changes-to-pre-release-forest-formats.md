# Allow breaking changes to pre-release Forest formats

Drawbridge is in pre-release development, and its Forest format is still evolving. Compatibility with older pre-release Forest formats is optional, so format changes can require users to recreate a Forest and obsolete migrations can be removed. Revisit this decision before the first release that promises a supported on-disk format.

## Retiring code and contracts

Before removing code, a model, a field, or an interface, check callers, entry points, deployed versions, and saved data. An older Forest may still contain a field that current code no longer writes. Preserve behavior that active consumers rely on, including migrations for [supported Forest formats](0002-store-forest-data-with-source-files.md).

The pre-release exception applies only to Forest formats. For other contracts, establish compatibility requirements at the start of the change. Ask the user only if the policy is unclear and carry their answer forward until they change it. Where breaking changes are allowed, remove redundant compatibility code. Reassess when deployed users or required migrations are involved.
