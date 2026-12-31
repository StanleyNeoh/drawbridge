import type { ForestOperations } from "./forest-router";

export function registerDiscoveryHandlers({ bound }: Pick<ForestOperations, "bound">) {
  // One Search panel belongs to each Forest session, including when detached.
  const pending = new WeakMap<object, symbol>();
  bound("search", (current, query, resourceId, kind, unavailable, offset) => {
    const token = Symbol();
    pending.set(current.discovery, token);
    return current.discovery.search(query, resourceId, kind, unavailable, offset,
      () => pending.get(current.discovery) === token);
  });
  bound("organize", (current, ...args) => current.discovery.organizeTree(...args));
  bound("links", current => current.discovery.cheatsheetLinks());
  bound("prepare-library", current => current.discovery.prepareLibrary());
}
