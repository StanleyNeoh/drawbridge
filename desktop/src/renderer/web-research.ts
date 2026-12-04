import type { WebResearchRecord, WebResearchRequest } from "../shared/web-research";
import { button, element } from "./workbench/elements";
import { workbenchPanel } from "./workbench/workbench-panel";
import "./web-research.css";

const panels = new WeakMap<HTMLElement, ReturnType<typeof createWebResearch>>();
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const reason = (error: unknown) => error instanceof Error ? error.message : "Web research is unavailable.";

function createWebResearch(owner: HTMLElement, session: string) {
  const host = window.drawbridge;
  const panel = workbenchPanel(owner, { title: "Web research", className: "wb-web-research", placement: "right", onClose: dispose });
  const query = element("input");
  query.required = true;
  const url = element("input");
  url.type = "url";
  url.maxLength = 8192;
  url.required = true;
  const search = element("button", undefined, "Search");
  const fetch = element("button", undefined, "Fetch");
  const cancel = button("Cancel request", () => cancelRequest("Web research canceled."));
  const history = element("select");
  history.append(element("option", undefined, "Select a saved request"));
  const status = element("p", "wb-web-status");
  status.setAttribute("role", "status");
  const result = element("section", "wb-web-result");
  result.setAttribute("aria-label", "Web research result");
  const explanation = element("p", undefined, "Search and Fetch send the query or URL to DeepSeek and save the results in this forest.");
  const forms = element("div", "wb-web-forms");
  forms.append(form("Search query", query, search, () => ({ kind: "search", query: query.value })),
    form("Page URL", url, fetch, () => ({ kind: "fetch", url: url.value })));
  panel.content.append(explanation, forms, cancel, label("Saved web research", history), status, result);

  let pending: string | undefined;
  let closed = false;
  let selection = 0;
  const accountChanged = host.onModelFilesAccountChanged(() => cancelRequest("The DeepSeek credential changed. Run the request again."));
  updateButtons();

  function label(title: string, control: HTMLElement) {
    const node = element("label", "wb-web-field");
    node.append(element("span", undefined, title), control);
    return node;
  }

  function form(title: string, input: HTMLInputElement, submit: HTMLButtonElement, request: () => WebResearchRequest) {
    const node = element("form");
    submit.type = "submit";
    node.append(label(title, input), submit);
    node.addEventListener("submit", event => { event.preventDefault(); void run(request()); });
    return node;
  }

  function updateButtons() {
    search.disabled = fetch.disabled = Boolean(pending);
    cancel.hidden = !pending;
    for (const item of result.querySelectorAll<HTMLButtonElement>("[data-fetch-result]")) item.disabled = Boolean(pending);
  }

  function cancelRequest(message: string) {
    const id = pending;
    if (!id) return;
    pending = undefined;
    updateButtons();
    status.textContent = message;
    void host.cancelWebResearch(session, id).catch(() => undefined);
  }

  function dispose() {
    closed = true;
    cancelRequest("");
    accountChanged();
    panels.delete(owner);
  }

  async function refreshHistory(selected?: string) {
    const items = await host.listWebResearch(session);
    if (closed) return;
    const placeholder = element("option", undefined, "Select a saved request");
    placeholder.value = "";
    history.replaceChildren(placeholder, ...items.map(item => {
      const option = element("option", undefined, `${item.kind === "search" ? "Search" : "Fetch"} · ${item.label} · ${dateTime.format(new Date(item.completedAt))}`);
      option.value = item.id;
      return option;
    }));
    if (selected) history.value = selected;
  }

  function source(record: WebResearchRecord, address: string) {
    const row = element("div", "wb-web-source");
    row.append(element("span", undefined, address), button("Open source", () => {
      void host.openWebResearchSource(session, record.id, address).catch(error => { status.textContent = reason(error); });
    }));
    return row;
  }

  function render(record: WebResearchRecord) {
    result.replaceChildren(element("time", undefined, dateTime.format(new Date(record.completedAt))));
    if (record.kind === "search") {
      result.append(element("h3", undefined, `Results for “${record.query}”`));
      if (record.hits.length === 0) result.append(element("p", undefined, "No results."));
      for (const hit of record.hits) {
        const item = element("article", "wb-web-hit");
        const actions = source(record, hit.url);
        const fetchResult = button("Fetch page", () => void run({ kind: "fetch", url: hit.url, searchId: record.id }));
        fetchResult.dataset.fetchResult = "";
        actions.append(fetchResult);
        item.append(element("h4", undefined, hit.title || hit.url), actions,
          element("p", undefined, hit.snippet || hit.summary));
        result.append(item);
      }
    } else {
      result.append(element("h3", undefined, record.title || "Fetched page"), source(record, record.url));
      if (record.search) result.append(element("p", undefined, `Found with “${record.search.query}”`));
      result.append(element("h4", undefined, "Fetched Markdown"), element("pre", undefined, record.markdown));
    }
    updateButtons();
  }

  async function run(request: WebResearchRequest) {
    if (pending || closed) return;
    const id = crypto.randomUUID();
    pending = id;
    selection += 1;
    updateButtons();
    status.textContent = request.kind === "search" ? "Searching DeepSeek…" : "Fetching through DeepSeek…";
    try {
      const account = await host.getModelFilesAccount();
      if (pending !== id || closed) return;
      if (!account.hasKey) throw new Error("Add a DeepSeek API key in Settings to use web research.");
      const record = await host.runWebResearch(session, account.revision, id, request);
      if (pending !== id || closed) return;
      render(record);
      status.textContent = "Saved to the forest.";
      await refreshHistory(id);
    } catch (error) {
      if (pending === id && !closed) status.textContent = reason(error);
    } finally {
      if (pending === id) {
        pending = undefined;
        updateButtons();
      }
    }
  }

  history.addEventListener("change", async () => {
    if (!history.value) return;
    const ticket = ++selection;
    try {
      const record = await host.readWebResearch(session, history.value);
      if (!closed && ticket === selection) {
        render(record);
        status.textContent = "";
      }
    } catch (error) { if (!closed && ticket === selection) status.textContent = reason(error); }
  });
  void refreshHistory().catch(error => { if (!closed) status.textContent = reason(error); });
  return panel;
}

export function showWebResearch(owner: HTMLElement, session: string) {
  let panel = panels.get(owner);
  if (!panel) {
    panel = createWebResearch(owner, session);
    panels.set(owner, panel);
  }
  panel.show();
}

export function closeWebResearch(owner: HTMLElement) { panels.get(owner)?.close(); }
