export function watchPanelDocument(panel: HTMLElement, bind: (owner: Document) => () => void) {
  let current: Document | undefined;
  let release: (() => void) | undefined;
  function refresh() {
    const owner = panel.ownerDocument;
    if (owner === current) return;
    release?.();
    current = owner;
    release = bind(owner);
  }
  refresh();
  return { refresh, dispose: () => release?.() };
}
