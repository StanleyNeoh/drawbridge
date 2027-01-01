# Keep Forests local and sync with Git

## Ownership

The [shared Store](0008-share-the-portable-forest-store.md) owns one active Forest under an exclusive lock. Web and native app libraries use IndexedDB. Desktop users may also grant access to one directory. An account grants access to Drawbridge AI. It has no role in saving or synchronizing a Forest.

## Terminal boundary

A [Forest terminal](../../packages/engine/src/platform/terminal.ts) can inspect ordinary working files and use [isomorphic-git](https://isomorphic-git.org/docs/en/fs) on a snapshot rooted at the active Forest. Commands never invoke a shell, load hooks or access the app profile. Git metadata stays in the Forest’s `.git` directory. The explorer and ZIP importer and exporter skip this directory. Provider traffic, recovery files and derived indexes stay local. A commit can include the research itself, including prompts and answers.

## Publishing changes

Flush pending edits before reading a snapshot. Check for concurrent changes before applying a command. On IndexedDB, validate the reopened Store before committing the changed entries in one transaction. For a desktop folder, stage writes using no-follow handles and keep the originals until the Store accepts the result. Concurrent external editing of a desktop folder is unsupported.

Clone creates a new working copy with the original committed identities. Pull requires a clean fast-forward. Merge creates a two-parent commit for independent changes and can combine distinct additions to the manifest. A conflict requires an explicit resolution. Never insert conflict markers into Forest records.

## Network boundary

Users initiate every transfer. Browser clients connect directly to a CORS-enabled Git smart HTTP endpoint or the [GitHub Git database API](https://docs.github.com/en/rest/git). Native clients use the same Git pack exchanges for GitHub and other HTTPS servers. Each exchange requires a time-limited, repository-specific system approval. Reject embedded credentials and redirects. Credentials live only for the command. The service defined in [ADR 0009](0009-deploy-clients-and-cloud-separately.md) never proxies Git traffic.

In the browser, the GitHub API can omit commit details such as a timezone offset. When exact object IDs differ, record a local mapping so a push preserves the original remote ancestry. GitHub requires a first branch before creating references. Initializing an empty repository therefore requires separate confirmation for a setup commit and a merge. Never force-update the remote.
