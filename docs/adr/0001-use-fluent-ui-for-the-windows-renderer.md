# Use Fluent UI for the Windows renderer

Drawbridge targets Windows and uses Electron to support a composable workbench. Use Fluent UI React as the renderer’s default component library and follow Windows Fluent conventions, including when revising controls currently styled with shadcn. This keeps controls and forms consistent across docked and detached windows while letting the workbench, editors, and viewers use components suited to their jobs.

The macOS and Linux ports reuse this renderer and its Fluent controls. Electron supplies the native application menu on macOS and the host selects the appropriate credential store and Forest lock for each operating system.
