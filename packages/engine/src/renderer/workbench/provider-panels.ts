import { isHtmlElement } from "./elements";
import type { ModelCallSelection } from "../chat/model-call-selection";
import type { OcrRequest, ProviderToolPage } from "../provider-tools";
import type { MediaApi } from "../reader/media-tools";
import "../chat/model-calls.css";
import "../model-files.css";
import "../table/data-table.css";
import "../provider-tools.css";

interface DockedPanel<Args extends unknown[]> {
  show(owner: HTMLElement, returnFocus: HTMLElement | undefined, source: HTMLElement, ...args: Args): void;
  close(owner: HTMLElement): void;
}

class LazyWorkbenchPanel<Args extends unknown[]> {
  private readonly pending = new WeakMap<HTMLElement, Set<object>>();
  private loading?: Promise<DockedPanel<Args>>;
  private panel?: DockedPanel<Args>;

  constructor(private readonly load: () => Promise<DockedPanel<Args>>, private readonly allowConcurrent = false) {}

  show(owner: HTMLElement, ...args: Args) { return this.showFrom(owner, owner, ...args); }

  async showFrom(owner: HTMLElement, source: HTMLElement, ...args: Args) {
    if (!owner.isConnected || !source.isConnected || owner.closest("[hidden]")) return;
    const document = source.ownerDocument;
    const active = document.activeElement;
    const focus = isHtmlElement(active) && active !== document.body ? active : source;
    if (this.panel) { this.panel.show(owner, focus, source, ...args); return; }
    const request = {};
    const requests = this.pending.get(owner) ?? new Set<object>();
    if (!this.allowConcurrent) requests.clear();
    requests.add(request);
    this.pending.set(owner, requests);
    this.loading ??= this.load().then(panel => this.panel = panel).finally(() => { this.loading = undefined; });
    try {
      const panel = await this.loading;
      if (this.pending.get(owner)?.has(request) && owner.isConnected && source.isConnected && !owner.closest("[hidden]")) panel.show(owner, focus, source, ...args);
    } catch (error) {
      if (this.pending.get(owner)?.has(request) && owner.isConnected && source.isConnected && !owner.closest("[hidden]")) throw error;
    } finally {
      requests.delete(request);
      if (!requests.size && this.pending.get(owner) === requests) this.pending.delete(owner);
    }
  }

  close(owner: HTMLElement) {
    this.pending.delete(owner);
    this.panel?.close(owner);
  }
}

export const providerTraffic = new LazyWorkbenchPanel<[selection?: ModelCallSelection, sessionId?: string]>(async () => {
  const { showModelCalls, closeModelCalls } = await import("../chat/model-calls");
  return { show: (owner, focus, source, selection, sessionId) => showModelCalls(owner, selection, sessionId, focus, source),
    close: closeModelCalls };
}, true);

export const providerToolPanels = new LazyWorkbenchPanel<[session?: string, api?: MediaApi, page?: ProviderToolPage, request?: OcrRequest]>(async () => {
  const { providerTools } = await import("../provider-tools");
  const tools = new WeakMap<HTMLElement, ReturnType<typeof providerTools>>();
  return { show(owner, focus, _source, session, api, page, request) {
    let view = tools.get(owner);
    if (!view) { view = providerTools(owner, session, api); tools.set(owner, view); }
    view.show(page, request, focus);
  }, close(owner) { tools.get(owner)?.close(); tools.delete(owner); } };
});

export function forestProviderTools(owner: HTMLElement, session: string, api: MediaApi, report: (message: string) => void) {
  return { show(page?: ProviderToolPage, request?: OcrRequest) {
    void providerToolPanels.show(owner, session, api, page, request).catch(error => report(String(error)));
  }, close() { providerToolPanels.close(owner); } };
}
