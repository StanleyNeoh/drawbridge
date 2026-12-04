import { createRoot } from "react-dom/client";
import { ArrowUpRightIcon } from "lucide-react";
import type { ChatAttemptV1 } from "../../shared/forest-contracts";
import { deepSeekUsage, type DeepSeekUsage } from "../../shared/deepseek-usage";
import { savedConversationCalls, type ModelCall, type ModelCallConversation, type ModelCallSummary, type TrafficBody } from "../../shared/model-calls";
import { DataTable, createDataColumnHelper } from "../table/data-table";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { JsonViewer, TextViewer, parseJson } from "./raw-text";
import "./model-calls.css";

type Payload = "Request" | "Response";
type SavedSelection = { kind: "saved"; entries: ModelCall[]; payload: Payload };
export type ModelCallSelection = SavedSelection | { kind: "conversation"; conversation: ModelCallConversation; openedAt: number };
const panels = new WeakMap<HTMLElement, ReturnType<typeof modelCallsPanel>>();
const detailWindows = new WeakMap<HTMLElement, Map<string, ReturnType<typeof openDetail>>>();
const clock = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit",
  minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "short" });
const count = new Intl.NumberFormat();
const usageFields = [
  ["inputTokens", "Input tokens"], ["outputTokens", "Output tokens"], ["totalTokens", "Total tokens"],
  ["cacheHitTokens", "Cached input tokens"], ["cacheMissTokens", "Uncached input tokens"],
  ["reasoningTokens", "Reasoning tokens"], ["safetyTokens", "Safety review tokens"],
  ["webSearches", "Web searches"], ["fetchedPages", "Fetched pages"], ["imageSearches", "Image searches"],
] as const satisfies ReadonlyArray<readonly [keyof DeepSeekUsage, string]>;

function destination(call: ModelCallSummary) {
  if (call.provider === "mock") return "Local mock";
  if (call.transport === "websocket") return "DeepSeek · WebSocket /" + call.endpoint;
  if (call.provider === "deepseek") return "DeepSeek · /" + (call.endpoint ?? "chat/completions");
  return "Saved reply";
}

export function savedCallSelection(attempt: ChatAttemptV1, conversation: ModelCallConversation, payload: Payload): SavedSelection {
  const entries = savedConversationCalls(attempt, conversation).filter(call => payload !== "Response" || call.hasResponse);
  if (!entries.length && attempt.status === "completed") entries.push({
    id: `${attempt.id}:reply`, startedAt: Date.parse(attempt.startedAt), feature: "Conversation reply", conversation,
    savedText: attempt.answer.text, hasResponse: true, source: "legacy", status: "completed",
  });
  return { kind: "saved", entries, payload };
}

function BinaryPayload({ body }: { body: Extract<TrafficBody, { kind: "binary" }> }) {
  function download(event: React.MouseEvent<HTMLButtonElement>) {
    const document = event.currentTarget.ownerDocument;
    const bytes = Uint8Array.from(atob(body.base64), char => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: body.mediaType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = body.filename ?? "provider-payload";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <p>{body.filename ?? body.mediaType} · {count.format(body.bytes)} bytes{" "}
    <button type="button" onClick={download}>Download</button></p>;
}

function WirePayload({ body }: { body?: TrafficBody }) {
  if (!body) return <p className="wb-model-status" role="status">No body captured.</p>;
  if (body.kind === "json") return <JsonViewer data={body.data} />;
  if (body.kind === "text") return <TextViewer text={body.text} />;
  if (body.kind === "binary") return <BinaryPayload body={body} />;
  return <dl>{body.parts.map(({ name, value }, index) => <div key={index}>
    <dt>{name}</dt><dd>{typeof value === "string" ? value : <BinaryPayload body={value} />}</dd>
  </div>)}</dl>;
}

function callPayload(sessionId?: string, wire = false) {
  const host = window.drawbridge;
  const content = element("section", "wb-model-details");
  content.setAttribute("aria-label", "Call details");
  const heading = element("p", "wb-model-destination");
  const metadata = element("dl", "wb-model-usage");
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
  content.append(heading, metadata, usage, controls, payloadHost);

  let current: ModelCallSummary | undefined;
  let fallback: ModelCall | undefined;
  let loaded: ModelCall | undefined;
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
    request.disabled = loaded?.request ? false : fallback ? !fallback.snapshot : !live;
    response.disabled = !current?.hasResponse && !(wire && (current?.status === "failed" || current?.status === "canceled"));
    const nextKey = current && JSON.stringify([current.id, payload, live, current.hasResponse, current.status, current.finishedAt]);
    if (nextKey === loadKey) return;
    loadKey = nextKey;
    const token = ++version;
    usage.hidden = true;
    usage.replaceChildren();
    metadata.replaceChildren();
    if (!current) { payloadKey = undefined; viewer.render(null); return; }
    heading.textContent = destination(current);
    const nextPayloadKey = JSON.stringify([current.id, payload]);
    if (payloadKey !== nextPayloadKey) viewer.render(<p className="wb-model-status">Loading call…</p>);
    payloadKey = nextPayloadKey;
    const recordUpdate = loaded || !live ? Promise.resolve(loaded) : host.readModelCall(current.id, sessionId, current.scope);
    void recordUpdate.then(record => {
      if (token !== version) return;
      const call = record ?? fallback;
      const snapshot = call?.snapshot;
      const text = snapshot?.response ?? call?.savedText;
      const data = (!wire || !call?.request) && call?.savedText === undefined && text !== undefined ? parseJson(text) : undefined;
      const summary = call?.usage ?? (snapshot?.provider === "deepseek" ? deepSeekUsage(data) : undefined);
      if (wire && call) {
        for (const [label, value] of [
          ["Drawbridge request ID", call.id], ["Provider request ID", call.providerRequestId],
          ["Time", stamp(call.startedAt)], ["Status", call.status], ["Provider", provider(call)], ["Model", call.model], ["Feature", call.feature],
          ["Initiator", call.initiator ?? call.conversation?.label], ["History", scopeLabel(call)], ["Source", sourceLabel(call)],
        ] as const) {
          if (value) metadata.append(element("dt", undefined, label), element("dd", undefined, value));
        }
      }
      if (summary) {
        for (const [key, label] of usageFields) {
          const value = summary[key];
          if (value !== undefined) usage.append(element("dt", undefined, label), element("dd", undefined, count.format(value)));
        }
        usage.hidden = false;
      }
      if (wire && call?.request) {
        const exchange = payload === "Request" ? call.request : call.response;
        viewer.render(<div key={nextPayloadKey}>
          {payload === "Response" && call.response && <p>{call.transport === "websocket" ? "WebSocket" : `HTTP ${call.response.status}`}
            {call.response.partial ? " · Partial response" : ""}</p>}
          {payload === "Request" && <p>{call.request.method} {call.request.url}</p>}
          {payload === "Response" && call.error && <p>{call.error}</p>}
          {exchange && Object.keys(exchange.headers).length > 0 && <details><summary>Headers</summary><JsonViewer data={exchange.headers} /></details>}
          {payload === "Response" && call.response?.frames?.length ? <>
            <h3>Received frames</h3>
            <JsonViewer data={call.response.frames} />
          </> : null}
          {payload === "Response" && call.response?.close && <p>Close {call.response.close.code} {call.response.close.reason}</p>}
          {(exchange?.body || payload === "Request" || call.transport !== "websocket") && <WirePayload body={exchange?.body} />}
        </div>);
        return;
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

  return { content, rounds, update(call?: ModelCallSummary, saved?: ModelCall, inHistory = false, next?: Payload, record?: ModelCall) {
    current = call;
    fallback = saved;
    loaded = record;
    live = inHistory;
    if (next) payload = next;
    render();
  }, close() { ++version; viewer.unmount(); } };
}

const column = createDataColumnHelper<ModelCallSummary>();
const callId = (call: ModelCallSummary) => call.id;
const initiator = (call: ModelCallSummary) => call.initiator ?? call.conversation?.label ?? "User";
const provider = (call: ModelCallSummary) => call.provider === "deepseek" ? "DeepSeek" : call.provider === "mock" ? "Local mock" : "Unknown";
const scopeLabel = (call: ModelCallSummary) => call.scope === "app" ? "App-wide" : "Forest";
const sourceLabel = (call: ModelCallSummary) => call.source === "legacy" ? "Legacy saved data"
  : call.source === "mock" || call.provider === "mock" ? "Local mock" : "Provider request";
const stamp = (time: number) => Number.isFinite(time) ? clock.format(new Date(time)) : "";
const tableOptions = { initialState: { sorting: [{ id: "startedAt", desc: true }] } };
const dateFilter = (value: string) => value ? Date.parse(value) : undefined;

function openDetail(workspace: HTMLElement, call: ModelCallSummary, relativeTo: { id: string }, sessionId?: string, fallback?: ModelCall) {
  const host = window.drawbridge;
  const payload = callPayload(sessionId, true);
  let closed = false;
  let inHistory = call !== fallback;
  let refreshVersion = 0;
  const docked = workbenchPanel(workspace, {
    title: "Provider traffic details", placement: "right", relativeTo,
    onClose() {
      closed = true;
      release();
      payload.close();
      detailWindows.get(workspace)?.delete(call.id);
    },
  });
  const unavailable = element("p", "wb-model-status", "This request is no longer in history.");
  unavailable.setAttribute("role", "status");
  unavailable.hidden = true;
  docked.content.append(payload.content, unavailable);
  const release = host.onModelCallsChanged(() => void refresh());
  payload.update(fallback, fallback);
  void refresh();
  async function refresh() {
    const version = ++refreshVersion;
    try {
      const record = await host.readModelCall(call.id, sessionId, call.scope);
      if (closed || version !== refreshVersion) return;
      if (!record && inHistory) { docked.close(); return; }
      inHistory ||= Boolean(record);
      unavailable.hidden = Boolean(record || fallback);
      payload.update(record ?? fallback, fallback, Boolean(record), undefined, record);
    } catch {
      if (!closed && version === refreshVersion) unavailable.hidden = false;
    }
  }
  return { panel: docked, scope: call.scope };
}

function modelCallsPanel(workspace: HTMLElement, placement?: "right", sessionId?: string) {
  const host = window.drawbridge;
  const details = detailWindows.get(workspace) ?? new Map<string, ReturnType<typeof openDetail>>();
  detailWindows.set(workspace, details);
  const panel = workbenchPanel(workspace, { title: "Provider traffic", className: "wb-model-calls", placement, onClose() {
    closed = true;
    release();
    table.unmount();
    savedViewer.close();
    panels.delete(workspace);
  } });
  const toolbar = element("div", "wb-model-toolbar");
  const all = button("Show all traffic", () => show());
  const clear = button("Clear Forest history", () => confirmClear("forest"));
  clear.hidden = !sessionId;
  const clearApp = button("Clear App-wide history", () => confirmClear("app"));
  const scope = element("span", "wb-model-scope");
  toolbar.append(all, clear, clearApp, scope);
  const dates = element("div", "wb-model-toolbar");
  function timestamp(label: string) {
    const field = element("input");
    field.type = "datetime-local";
    field.step = "0.001";
    const wrapper = element("label", undefined, label + " ");
    wrapper.append(field);
    field.addEventListener("input", render);
    dates.append(wrapper);
    return field;
  }
  const from = timestamp("From");
  const to = timestamp("Through");
  const split = element("div", "wb-model-split");
  const list = element("div", "wb-model-list");
  const table = createRoot(list);
  const savedViewer = callPayload(sessionId);
  const rounds = savedViewer.rounds;
  const status = element("p", "wb-model-status");
  status.setAttribute("role", "status");
  status.hidden = true;
  split.append(list, savedViewer.content);
  panel.content.append(toolbar, dates, status, split);

  let closed = false;
  let summaries: ModelCallSummary[] = [];
  let selection: ModelCallSelection | undefined;
  let selected: string | undefined;
  let tableVersion = 0;
  let refreshVersion = 0;
  let error = "";
  const release = host.onModelCallsChanged(() => void refresh());
  const columns = column.columns([
    column.accessor("startedAt", { header: "Time", enableColumnFilter: false, enableGlobalFilter: false, sortDescFirst: true,
      cell: ({ cell }) => <time>{stamp(cell.getValue())}</time> }),
    column.accessor("id", { header: "Drawbridge request ID", enableColumnFilter: false, enableSorting: false,
      cell: ({ cell }) => <span className="wb-traffic-id" title={cell.getValue()}>{cell.getValue()}</span> }),
    column.accessor(call => [initiator(call), call.conversation?.id].filter(Boolean).join(" "), {
      id: "initiator", header: "Initiator", cell: ({ row }) => initiator(row.original),
    }),
    column.accessor(provider, { id: "provider", header: "Provider" }),
    column.accessor(call => call.model ?? "", { id: "model", header: "Model" }),
    column.accessor("feature", { header: "Feature" }),
    column.accessor(call => call.status ?? "", { id: "status", header: "Status" }),
    column.accessor(scopeLabel, { id: "history", header: "History" }),
    column.accessor(sourceLabel, { id: "source", header: "Source" }),
    column.display({ id: "inspect", header: "Details", cell: ({ row }) =>
      <button type="button" className="wb-button wb-icon-button" data-call-id={row.id} aria-label={`Inspect ${initiator(row.original)}`}
        data-icon-tooltip="Open request details" aria-pressed={selected === row.id} onClick={() => inspect(row.original)}>
        <ArrowUpRightIcon size={16} aria-hidden="true" />
      </button> }),
  ]);

  function inspect(call: ModelCallSummary) {
    selected = call.id;
    const existing = details.get(call.id);
    const fallback = selection?.kind === "saved" ? selection.entries.find(entry => entry.id === call.id) : undefined;
    const detail = existing ?? openDetail(workspace, call, panel, sessionId, fallback);
    details.set(call.id, detail);
    render();
    detail.panel.show();
  }

  function render() {
    const saved = selection?.kind === "saved" ? selection : undefined;
    const conversation = selection?.kind === "conversation" ? selection : undefined;
    const fallback = saved?.entries.find(call => call.id === rounds.value);
    const live = fallback && summaries.find(call => call.id === fallback.id);
    const history = saved ? (fallback ? [live ?? fallback] : [])
      : conversation ? summaries.filter(call => call.conversation?.id === conversation.conversation.id && call.startedAt >= conversation.openedAt)
      : summaries;
    const after = dateFilter(from.value);
    const before = dateFilter(to.value);
    const candidates = history.filter(call => (after === undefined || call.startedAt >= after) &&
      (before === undefined || call.startedAt <= before));
    table.render(<DataTable key={tableVersion} label="Provider traffic" data={candidates} columns={columns}
      getRowId={callId} searchLabel="Search Provider traffic" emptyMessage="No Provider traffic." noMatchesMessage="No matching requests."
      selectedRowId={selected} onRowActivate={inspect} options={tableOptions} />);
    status.textContent = error;
    status.hidden = !error;
    all.hidden = !selection;
    scope.textContent = saved ? "Selected call" : conversation?.conversation.label ?? "";
    scope.title = conversation ? `${conversation.conversation.label} · Calls since this tab opened` : "";
    split.classList.toggle("wb-model-saved-call", Boolean(fallback));
    savedViewer.update(live ?? fallback, fallback, Boolean(live));
  }

  async function refresh() {
    const version = ++refreshVersion;
    try {
      const calls = await host.listModelCalls(sessionId);
      if (closed || version !== refreshVersion) return;
      summaries = calls;
      error = "";
    } catch {
      if (closed || version !== refreshVersion) return;
      error = "Could not load Provider traffic.";
    }
    render();
  }
  function show(next?: ModelCallSelection) {
    selection = next;
    ++tableVersion;
    const saved = next?.kind === "saved" ? next : undefined;
    const initial = saved && (saved.entries.findLast(call => call.feature === "Web research") ?? saved.entries.at(-1));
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
  function confirmClear(scope: "forest" | "app") {
    const label = scope === "forest" ? "Clear Forest history" : "Clear App-wide history";
    const description = scope === "forest" ? "this Forest" : "the application";
    const dialog = element("dialog", "wb-dialog");
    dialog.setAttribute("aria-label", label);
    const cancel = button("Cancel", () => dialog.close());
    const confirm = button(label, async () => {
      confirm.disabled = true;
      try {
        await host.clearModelCalls(scope, sessionId);
        for (const detail of details.values()) if (detail.scope === scope) detail.panel.close();
        if (!closed) show();
      } catch {
        if (!closed) { error = `Could not clear Provider traffic for ${description}.`; render(); }
      } finally {
        dialog.close();
      }
    });
    dialog.append(element("p", undefined, `Delete Provider traffic and its captured payloads for ${description}?`), cancel, confirm);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    panel.content.append(dialog);
    dialog.showModal();
    cancel.focus();
  }
  rounds.addEventListener("change", () => { selected = rounds.value; render(); });
  return { show, close: panel.close };
}

export function showModelCalls(workspace: HTMLElement, selection?: ModelCallSelection, placement?: "right", sessionId?: string) {
  let panel = panels.get(workspace);
  if (!panel) { panel = modelCallsPanel(workspace, placement, sessionId); panels.set(workspace, panel); }
  panel.show(selection);
}

export function closeModelCalls(workspace: HTMLElement) {
  panels.get(workspace)?.close();
  for (const detail of detailWindows.get(workspace)?.values() ?? []) detail.panel.close();
}
