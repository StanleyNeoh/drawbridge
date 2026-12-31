export function watchPanelDocument(panel: HTMLElement, bind: (owner: Document) => () => void) {
  let current: Document | undefined;
  let release: (() => void) | undefined;
  let disposed = false;
  function refresh() {
    const owner = panel.ownerDocument;
    if (disposed || owner === current) return;
    release?.();
    current = owner;
    release = bind(owner);
  }
  refresh();
  return { refresh, dispose() {
    if (disposed) return;
    disposed = true;
    release?.();
    current = undefined;
    release = undefined;
  } };
}
