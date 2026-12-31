# Own Forest sessions in the Electron host

Docked and detached windows can act on the same Forest while work is still in flight. The Electron host owns the Forest session and its lock, and renderers issue typed requests through preload that the host validates before dispatch. This gives requests a single session boundary and lets already admitted work drain against its original Forest before the host releases the lock.

The Electron session owner and its IPC tests now live in drawbridge-legacy.
