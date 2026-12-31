# Own Forest sessions in the host

The browser and native clients use the [same portable Forest Store](0008-share-the-portable-forest-store.md).

Docked and detached windows can act on the same Forest while work is in flight. A single host owns each session and validates typed requests before dispatch. Already admitted work drains against the original Forest before the host releases its lock.
