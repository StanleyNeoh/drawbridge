import { createRoot } from "react-dom/client";
import type { ChatAttemptV1 } from "../../shared/forest-contracts";
import { deepSeekUsage, type DeepSeekUsage } from "../../shared/deepseek-usage";
import type { ModelCall, ModelCallConversation, ModelCallSummary } from "../../shared/model-calls";
import { DataTable, createDataColumnHelper } from "../table/data-table";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { JsonViewer, TextViewer, parseJson } from "./raw-text";
import "./model-calls.css";

type Payload = "Request" | "Response";
type SavedSelection = { kind: "saved"; entries: ModelCall[]; payload: Payload };
export type ModelCallSelection = SavedSelection | { kind: "conversation"; conversation: ModelCallConversation; openedAt: number };
const panels = new WeakMap<HTMLElement, ReturnType<typeof modelCallsPanel>>();
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 });
const count = new Intl.NumberFormat();
const usageFields = [
  ["inputTokens", "Input tokens"], ["outputTokens", "Output tokens"], ["totalTokens", "Total tokens"],
  ["cacheHitTokens", "Cached input tokens"], ["cacheMissTokens", "Uncached input tokens"],
  ["reasoningTokens", "Reasoning tokens"], ["safetyTokens", "Safety review tokens"],
  ["webSearches", "Web searches"], ["fetchedPages", "Fetched pages"], ["imageSearches", "Image searches"],
] as const satisfies ReadonlyArray<readonly [keyof DeepSeekUsage, string]>;

function destination(call: ModelCallSummary) {
  if (call.provider === "mock") return "Local mock";
  if (call.provider === "deepseek") return "DeepSeek · POST /" + (call.endpoint ?? "chat/completions");
  return "Saved reply";
}

export function savedCallSelection(attempt: ChatAttemptV1, conversation: ModelCallConversation, payload: Payload): SavedSelection {
  const feature = (purpose?: string) => {
    if (purpose === "web-tool" || purpose === "hosted-answer") return "Web tool";
    if (purpose && ["citation-resolution", "local-citations", "citation-clarification"].includes(purpose)) return "Citation resolution";
    return "Conversation reply";
  };
  const entries = (attempt.requests ?? []).flatMap<ModelCall>((snapshot, index) =>
    payload === "Response" && snapshot.response === undefined ? [] : [{
      id: snapshot.callId ?? `${attempt.id}:${index}`,
      startedAt: snapshot.calledAt ?? Date.parse(attempt.startedAt),
      feature: feature(snapshot.purpose), conversation, provider: snapshot.provider, endpoint: snapshot.endpoint,
      snapshot, hasResponse: snapshot.response !== undefined,
    }]);
  if (!entries.length && attempt.status === "completed") entries.push({
    id: `${attempt.id}:reply`, startedAt: Date.parse(attempt.startedAt), feature: "Conversation reply", conversation,
    savedText: attempt.answer.text, hasResponse: true,
  });
  return { kind: "saved", entries, payload };
}

function callPayload() {
  const host = window.drawbridge;
  const content = element("section", "wb-model-details");
  content.setAttribute("aria-label", "Call details");
  const heading = element("p", "wb-model-destination");
  const usage = element("dl", "wb-model-usage");
  usage.setAttribute("aria-label", "Usage");
  usage.hidden = true;
  const controls = element("div", "wb-raw-toolbar wb-model-payload-controls");
  const request = button("Request", () => showPayload("Request"));
  const response = button("Response", () => showPayload("Response"));
  const rounds = element("select");
  rounds.hidden = true;
  controls.append(request, response, rounds);
  const payloadHost = element("div", "wb-model-payload");
  const viewer = createRoot(payloadHost);
  content.append(heading, usage, controls, payloadHost);

  let current: ModelCallSummary | undefined;
  let fallback: ModelCall | undefined;
  let live = false;
  let payload: Payload = "Request";
  let loadKey: string | undefined;
  let payloadKey: string | undefined;
  let version = 0;

  function showPayload(next: Payload) {
    payload = next;
    render();
  }
  function render() {
    content.hidden = !current;
    request.setAttribute("aria-pressed", String(payload === "Request"));
    response.setAttribute("aria-pressed", String(payload === "Response"));
    request.disabled = !live && !fallback?.snapshot;
    response.disabled = !current?.hasResponse;
    const nextKey = current && JSON.stringify([current.id, payload, live, current.hasResponse]);
    if (nextKey === loadKey) return;
    loadKey = nextKey;
    const token = ++version;
    usage.hidden = true;
    usage.replaceChildren();
    if (!current) { payloadKey = undefined; viewer.render(null); return; }
    heading.textContent = destination(current);
    const nextPayloadKey = JSON.stringify([current.id, payload]);
    if (payloadKey !== nextPayloadKey) viewer.render(<p className="wb-model-status">Loading call…</p>);
    payloadKey = nextPayloadKey;
    void (live ? host.readModelCall(current.id) : Promise.resolve(undefined)).then(record => {
      if (token !== version) return;
      const call = record ?? fallback;
      const snapshot = call?.snapshot;
      const text = snapshot?.response ?? call?.savedText;
      const data = call?.savedText === undefined && text !== undefined ? parseJson(text) : undefined;
      const summary = snapshot?.provider === "deepseek" ? deepSeekUsage(data) : undefined;
      if (summary) {
        for (const [key, label] of usageFields) {
          const value = summary[key];
          if (value !== undefined) usage.append(element("dt", undefined, label), element("dd", undefined, count.format(value)));
        }
        usage.hidden = false;
      }
      if (payload === "Request" && call?.snapshot) {
        viewer.render(<JsonViewer key={nextPayloadKey} data={call.snapshot.body} />);
        return;
      }
      if (payload === "Request") {
        viewer.render(<p className="wb-model-status">No request captured.</p>);
        return;
      }
      viewer.render(text === undefined ? <p className="wb-model-status">No response captured.</p> : data === undefined
        ? <TextViewer key={nextPayloadKey} text={text} /> : <JsonViewer key={nextPayloadKey} data={data} source={text} />);
    }).catch(() => {
      if (token === version) viewer.render(<p className="wb-model-status">Could not read this call.</p>);
    });
  }

  return { content, rounds, update(call?: ModelCallSummary, saved?: ModelCall, inHistory = false, next?: Payload) {
    current = call;
    fallback = saved;
    live = inHistory;
    if (next) payload = next;
    render();
  }, close() { ++version; viewer.unmount(); } };
}

const column = createDataColumnHelper<ModelCallSummary>();
const callId = (call: ModelCallSummary) => call.id;
const initiator = (call: ModelCallSummary) => call.conversation ? `${call.conversation.label} · ${call.feature}` : call.feature;

function modelCallsPanel(workspace: HTMLElement, placement?: "right") {
  const host = window.drawbridge;
  const details = new Map<string, ReturnType<typeof openDetail>>();
  const panel = workbenchPanel(workspace, { title: "Model calls", className: "wb-model-calls", placement, onClose() {
    closed = true;
    release();
    for (const detail of details.values()) detail.panel.close();
    table.unmount();
    savedViewer.close();
    panels.delete(workspace);
  } });
  const toolbar = element("div", "wb-model-toolbar");
  const all = button("Show all calls", () => show());
  const clear = button("Clear", () => void clearHistory());
  const scope = element("span", "wb-model-scope");
  toolbar.append(all, clear, scope);
  const split = element("div", "wb-model-split");
  const list = element("div", "wb-model-list");
  const table = createRoot(list);
  const savedViewer = callPayload();
  const rounds = savedViewer.rounds;
  const status = element("p", "wb-model-status");
  status.setAttribute("role", "status");
  status.hidden = true;
  split.append(list, savedViewer.content);
  panel.content.append(toolbar, status, split);

  let closed = false;
  let summaries: ModelCallSummary[] = [];
  let selection: ModelCallSelection | undefined;
  let selected: string | undefined;
  let tableVersion = 0;
  let refreshVersion = 0;
  let error = "";
  const release = host.onModelCallsChanged(() => void refresh());
  const columns = column.columns([
    column.accessor("startedAt", { header: "Time", enableColumnFilter: false, enableGlobalFilter: false, cell({ cell }) {
      const stamp = new Date(cell.getValue());
      return Number.isFinite(stamp.getTime()) ? <time title={stamp.toLocaleString()}>{clock.format(stamp)}</time> : null;
    } }),
    column.accessor(call => [initiator(call), call.conversation?.id].filter(Boolean).join(" "), {
      id: "initiator", header: "Initiator", cell: ({ row }) => initiator(row.original),
    }),
    column.accessor(destination, { id: "destination", header: "Destination", cell: ({ cell }) => cell.getValue() }),
    column.display({ id: "inspect", header: "Details", cell: ({ row }) =>
      <button type="button" data-call-id={row.id} aria-label={`Inspect ${initiator(row.original)}`}
        aria-pressed={selected === row.id} onClick={() => inspect(row.original)}>Open</button> }),
  ]);

  function openDetail(call: ModelCallSummary, fallback?: ModelCall) {
    const payload = callPayload();
    const docked = workbenchPanel(panel.content, {
      title: "Model call details", placement: "right", relativeTo: panel,
      onClose() { payload.close(); details.delete(call.id); },
    });
    const unavailable = element("p", "wb-model-status", "This call is no longer in history.");
    unavailable.setAttribute("role", "status");
    docked.content.append(payload.content, unavailable);
    return { panel: docked, update(current?: ModelCallSummary) {
      unavailable.hidden = Boolean(current || fallback);
      payload.update(current ?? fallback, fallback, Boolean(current));
    } };
  }

  function inspect(call: ModelCallSummary) {
    selected = call.id;
    const existing = details.get(call.id);
    const fallback = selection?.kind === "saved" ? selection.entries.find(entry => entry.id === call.id) : undefined;
    const detail = existing ?? openDetail(call, fallback);
    details.set(call.id, detail);
    render();
    detail.panel.show();
  }

  function render() {
    const saved = selection?.kind === "saved" ? selection : undefined;
    const conversation = selection?.kind === "conversation" ? selection : undefined;
    const fallback = saved?.entries.find(call => call.id === rounds.value);
    const live = fallback && summaries.find(call => call.id === fallback.id);
    const candidates = saved ? (fallback ? [live ?? fallback] : [])
      : conversation ? summaries.filter(call => call.conversation?.id === conversation.conversation.id && call.startedAt >= conversation.openedAt)
      : summaries;
    table.render(<DataTable key={tableVersion} label="Model calls" data={candidates} columns={columns}
      getRowId={callId} searchLabel="Filter calls" emptyMessage="No model calls." noMatchesMessage="No matching calls."
      selectedRowId={selected} />);
    status.textContent = error;
    status.hidden = !error;
    all.hidden = !selection;
    scope.textContent = saved ? "Selected call" : conversation?.conversation.label ?? "";
    scope.title = conversation ? `${conversation.conversation.label} · Calls since this tab opened` : "";
    split.classList.toggle("wb-model-saved-call", Boolean(fallback));
    savedViewer.update(live ?? fallback, fallback, Boolean(live));
    for (const [id, detail] of details) detail.update(summaries.find(call => call.id === id));
  }

  async function refresh() {
    const version = ++refreshVersion;
    try {
      const calls = await host.listModelCalls();
      if (closed || version !== refreshVersion) return;
      summaries = calls;
      error = "";
    } catch {
      if (closed || version !== refreshVersion) return;
      error = "Could not load model calls.";
    }
    render();
  }
  function show(next?: ModelCallSelection) {
    selection = next;
    ++tableVersion;
    const saved = next?.kind === "saved" ? next : undefined;
    const initial = saved && (saved.entries.findLast(call => call.feature === "Web tool") ?? saved.entries.at(-1));
    selected = initial?.id;
    rounds.replaceChildren(...(saved?.entries.map((call, index) => {
      const suffix = call.feature === "Conversation reply" ? "" : ` · ${call.feature}`;
      return new Option(`${saved.payload} ${index + 1}${suffix}`, call.id);
    }) ?? []));
    rounds.hidden = !saved || (saved.entries.length <= 1 && !saved.entries.some(call => call.feature !== "Conversation reply"));
    rounds.setAttribute("aria-label", saved?.payload ?? "Call round");
    rounds.value = selected ?? "";
    savedViewer.update(initial, initial, false, saved?.payload ?? "Request");
    render();
    panel.show();
    void refresh();
  }
  async function clearHistory() {
    clear.disabled = true;
    try {
      await host.clearModelCalls();
      if (!closed) {
        for (const detail of details.values()) detail.panel.close();
        show();
      }
    } catch {
      if (!closed) { error = "Could not clear model calls."; render(); }
    } finally { clear.disabled = false; }
  }
  rounds.addEventListener("change", () => { selected = rounds.value; render(); });
  return { show, close: panel.close };
}

export function showModelCalls(workspace: HTMLElement, selection?: ModelCallSelection, placement?: "right") {
  let panel = panels.get(workspace);
  if (!panel) { panel = modelCallsPanel(workspace, placement); panels.set(workspace, panel); }
  panel.show(selection);
}

export function closeModelCalls(workspace: HTMLElement) {
  panels.get(workspace)?.close();
}
