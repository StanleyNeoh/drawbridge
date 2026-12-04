# Task ledger

Use the [task guide](../sections/deep-work/task.md) for entries, state changes, and retention.

Next task ID — `T-051`

## Tasks

Verified tasks T-018–T-030 are recorded in the [workbench and hosted research review](../review/iterations/2026-12-04-workbench-and-hosted-research.md).

Verified T-031 is recorded in the [PDF deletion review](../review/iterations/2026-12-04-pdf-deletion.md).
Verified T-032 and T-040 are recorded in the [PDF wheel controls and Settings navigation review](../review/iterations/2026-12-04-pdf-wheel-and-settings.md).
Verified T-033 is recorded in the [raw text viewer review](../review/iterations/2026-12-04-raw-text-viewer.md) and [source disclosure recheck](../review/iterations/2026-12-04-raw-source-disclosure-recheck.md).
Verified T-034 and T-036 are recorded in the [workbench panels and research foundations review](../review/iterations/2026-12-04-panel-and-research-foundations.md).
Verified T-035 is recorded in the [native panel scaling recheck](../review/iterations/2026-12-04-native-panel-scale-recheck.md).
Verified T-037 and T-039 are recorded in the [tool preferences and root context review](../review/iterations/2026-12-04-tools-and-root-context.md).
Verified T-038, T-041, and T-044 are recorded in the [workbench closeout review](../review/iterations/2026-12-04-workbench-closeout.md).
Verified T-042 is recorded in the [dockable Explorer review](../review/iterations/2026-12-04-dockable-explorer.md).
Verified T-043 is recorded in the [Views menu review](../review/iterations/2026-12-04-views-menu.md).
Verified T-045 is recorded in the [node tools and renderer policy recheck](../review/iterations/2026-12-04-node-foundations-recheck.md).

- **T-046 · Dockable PDF and conversation windows with tabs and fullscreen (queued)**
  - **Acceptance** — The PDF viewer and conversation support the same docking and undocking controls as other dockable windows. Dockable windows support tabs with the same opening, switching, and closing behavior as the existing PDF viewer and conversation tabs. Each dockable window can enter and exit fullscreen and return to its prior layout. Verify docking, tab switching, and fullscreen round trips with both a PDF and a conversation open.

- **T-047 · Reusable recursive JSON and text viewers (queued)**
  - **Acceptance** — Raw request and response inspection opens in the reusable JSON viewer. A button inside that viewer toggles between structured and raw JSON views, replacing the separate raw JSON block below the structured view. In the structured view, every JSON string value is clickable and long strings appear as short previews. Clicking a string opens its complete value in the reusable text viewer.
  - **Acceptance** — The text viewer toggles between verbatim raw text, including any embedded JSON, and a pretty view that renders Markdown. In pretty mode, recognizable embedded JSON appears as a compact clickable preview that opens the parsed value in another JSON viewer. Verify repeated navigation in both directions with nested JSON and text.
  - **Acceptance** — Use the shared recursive viewers wherever the app displays JSON. Verify that other JSON display surfaces offer the same raw toggle and clickable string previews as raw request and response inspection.

- **T-048 · Generated conversation labels and top-bar controls (queued)**
  - **Acceptance** — When the first question is submitted, display that question as the conversation label immediately and ask the model API to generate a short, descriptive label based on it. Save and display the generated label when it arrives. Keep the first-question label if generation fails, and preserve any manual rename made while generation was pending.
  - **Acceptance** — Replace Chat Details in the conversation top bar with these controls in left-to-right order: the conversation label, an anchored-source jump icon, and a bookmark icon. Clicking the label turns it into an inline input and saving persists the new name. Show the source icon only for anchored conversations and jump to the anchored source on click. The bookmark icon toggles bookmarking and reflects the saved state.
  - **Acceptance** — Verify the placeholder-to-generated transition, a manual rename while generation is pending, the header with and without an anchor, and persisted labels and bookmarks after reopening.

- **T-049 · Shared dockable window title bars and tab overflow (queued)**
  - **Acceptance** — The file explorer, all window panels, PDF viewer, and conversations use the same reusable dockable window title bar. With one tab, the title bar displays that tab’s name. With multiple tabs, the tabs appear directly in the title bar and the window controls, including collapse, detach or dock, and close, sit at the right edge.
  - **Acceptance** — When tabs overflow, they fade beneath the right-hand controls. The tab strip scrolls horizontally so hidden tabs can be brought into view and selected while the window controls stay visible and usable. Verify the transition between one and multiple tabs and check overflow in both docked and detached windows.
  - **Owner and dependencies** — Depends on T-046 for shared docking and tab support.

- **T-050 · Consolidate tool and source context settings under Forest Nodes (queued)**
  - **Acceptance** — Rename the Settings section from Tools to Forest Nodes. Remove the standalone Source Context page and put Tools and Source Context sections on each node type’s settings page for PDF, Markdown, and Conversation. The Tools section uses checkboxes to set which tools are allowed for that node type. The Source Context section configures the default for forest roots of that type.
  - **Acceptance** — PDF defaults to zero pages before, zero pages after, and All pages off. Enabling All pages disables both page-count controls and uses the whole PDF. Markdown settings state that the whole Markdown file will be sent as context. Conversation settings let the user choose between the full conversation history and the selected chat bubble.
  - **Acceptance** — Verify that per-type tool selections and configurable context defaults persist and are applied when starting from the corresponding forest root.
