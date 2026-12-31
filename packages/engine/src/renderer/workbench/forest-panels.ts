import type { IContentRenderer } from "dockview";

export interface ForestPanel {
  element: HTMLElement;
  refreshDocument(): void;
  dispose(): void;
}

export function createForestPanels<Panel extends ForestPanel>(requestClose?: (id: string) => void) {
  const panels = new Map<string, Panel>();
  return {
    get: (id: string) => panels.get(id),
    entries: () => panels.entries(),
    mount(id: string, panel: Panel): IContentRenderer {
      panels.set(id, panel);
      panel.element.tabIndex = -1;
      let location: { dispose(): void } | undefined;
      let released = false;
      function refreshDocument() {
        queueMicrotask(() => {
          if (!released && panels.get(id) === panel) panel.refreshDocument();
        });
      }
      return {
        element: panel.element,
        init({ api }) {
          if (requestClose) api.close = () => requestClose(id);
          location = api.onDidLocationChange(refreshDocument);
        },
        onShow: refreshDocument,
        dispose() {
          if (released) return;
          released = true;
          location?.dispose();
          if (panels.get(id) === panel) panels.delete(id);
          panel.dispose();
        },
      };
    },
  };
}
