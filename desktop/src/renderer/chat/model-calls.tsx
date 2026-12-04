import { createRoot } from "react-dom/client";
import type { ChatAttemptV1 } from "../../shared/forest-contracts";
import type { ModelCall, ModelCallConversation, ModelCallSummary } from "../../shared/model-calls";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { JsonViewer, TextViewer, parseJson } from "./raw-text";
import "./model-calls.css";

type Payload = "Request" | "Response";
type SavedSelection = { kind: "saved"; entries: ModelCall[]; payload: Payload };
export type ModelCallSelection = SavedSelection | { kind: "conversation"; conversation: ModelCallConversation; openedAt: number };
const panels = new WeakMap<HTMLElement, ReturnType<typeof modelCallsPanel>>();
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 });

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

function modelCallsPanel(workspace: HTMLElement) {
  const host = window.drawbridge;
  const panel = workbenchPanel(workspace, { title: "Model calls", className: "wb-model-calls", onClose() {
    closed = true;
    release();
    viewer.unmount();
    panels.delete(workspace);
  } });
  const toolbar = element("div", "wb-model-toolbar");
  const filter = element("input");
  filter.type = "search";
  filter.placeholder = "Filter calls";
  filter.setAttribute("aria-label", "Filter calls");
  const all = button("Show all calls", () => show());
  const clear = button("Clear", () => void clearHistory());
  const scope = element("span", "wb-model-scope");
  toolbar.append(filter, all, clear, scope);

  const split = element("div", "wb-model-split");
  const list = element("div", "wb-model-list");
  const table = element("table");
  table.setAttribute("aria-label", "Model calls");
  const head = table.createTHead().insertRow();
  for (const name of ["Time", "Initiator", "Destination"]) {
    const heading = element("th", undefined, name);
    heading.scope = "col";
    head.append(heading);
  }
  const rows = table.createTBody();
  const status = element("p", "wb-model-status");
  status.setAttribute("role", "status");
  list.append(table, status);

  const details = element("section", "wb-model-details");
  details.setAttribute("aria-label", "Call details");
  const heading = element("p", "wb-model-destination");
  const controls = element("div", "wb-raw-toolbar wb-model-payload-controls");
  const request = button("Request", () => viewPayload("Request"));
  const response = button("Response", () => viewPayload("Response"));
  const rounds = element("select");
  controls.append(request, response, rounds);
  const payloadHost = element("div", "wb-model-payload");
  const viewer = createRoot(payloadHost);
  details.append(heading, controls, payloadHost);
  split.append(list, details);
  panel.content.append(toolbar, split);

  let closed = false;
  let summaries: ModelCallSummary[] = [];
  let selection: ModelCallSelection | undefined;
  let selected: string | undefined;
  let payload: Payload = "Request";
  let recordsKey = "";
  let loadKey: string | undefined;
  let refreshVersion = 0;
  let loadVersion = 0;
  let error = "";
  const release = host.onModelCallsChanged(() => void refresh());

  function render() {
    const saved = selection?.kind === "saved" ? selection : undefined;
    const conversation = selection?.kind === "conversation" ? selection : undefined;
    const fallback = saved?.entries.find(call => call.id === selected);
    const candidates = saved ? (fallback ? [summaries.find(call => call.id === fallback.id) ?? fallback] : [])
      : conversation ? summaries.filter(call => call.conversation?.id === conversation.conversation.id && call.startedAt >= conversation.openedAt)
      : summaries;
    const search = filter.value.trim().toLocaleLowerCase();
    const visible = candidates.filter(call => [call.feature, call.conversation?.label, call.conversation?.id, destination(call)]
      .some(value => value?.toLocaleLowerCase().includes(search)));
    if (!saved && !visible.some(call => call.id === selected)) selected = visible[0]?.id;
    const key = JSON.stringify([visible.map(({ id }) => id), selected]);
    if (key !== recordsKey) {
      recordsKey = key;
      const focused = (list.ownerDocument.activeElement as HTMLElement | null)?.dataset.callId;
      rows.replaceChildren(...visible.map(call => {
        const row = element("tr");
        row.toggleAttribute("data-selected", selected === call.id);
        const time = row.insertCell();
        const stamp = new Date(call.startedAt);
        if (Number.isFinite(stamp.getTime())) {
          time.textContent = clock.format(stamp);
          time.title = stamp.toLocaleString();
        }
        const initiator = call.conversation ? `${call.conversation.label} · ${call.feature}` : call.feature;
        const select = element("button", "wb-model-call", initiator);
        select.type = "button";
        select.dataset.callId = call.id;
        select.setAttribute("aria-pressed", String(selected === call.id));
        row.insertCell().append(select);
        row.insertCell().textContent = destination(call);
        row.addEventListener("click", () => { selected = call.id; render(); });
        if (focused === call.id) queueMicrotask(() => select.focus({ preventScroll: true }));
        return row;
      }));
    }
    status.textContent = error || (visible.length ? "" : search ? "No matching calls." : "No model calls.");
    all.hidden = !selection;
    scope.textContent = saved ? "Selected call" : conversation?.conversation.label ?? "";
    scope.title = conversation ? `${conversation.conversation.label} · Calls since this tab opened` : "";
    const current = visible.find(call => call.id === selected);
    details.hidden = !current;
    request.setAttribute("aria-pressed", String(payload === "Request"));
    response.setAttribute("aria-pressed", String(payload === "Response"));
    request.disabled = !!fallback && !fallback.snapshot;
    response.disabled = !current?.hasResponse;
    const nextKey = current && `${current.id}:${payload}:${payload === "Response" && current.hasResponse}`;
    if (nextKey === loadKey) return;
    loadKey = nextKey;
    const version = ++loadVersion;
    if (!current) { viewer.render(null); return; }
    heading.textContent = destination(current);
    const live = summaries.some(call => call.id === current.id);
    void (live ? host.readModelCall(current.id) : Promise.resolve(undefined)).then(record => {
      if (closed || version !== loadVersion) return;
      const call = record ?? fallback;
      if (payload === "Request" && call?.snapshot) {
        viewer.render(<JsonViewer key={nextKey} data={call.snapshot.body} />);
        return;
      }
      const text = call?.snapshot?.response ?? call?.savedText;
      const data = call?.savedText === undefined && text !== undefined ? parseJson(text) : undefined;
      viewer.render(text === undefined ? <p className="wb-model-status">No response captured.</p> : data === undefined
        ? <TextViewer key={nextKey} text={text} /> : <JsonViewer key={nextKey} data={data} source={text} />);
    }).catch(() => {
      if (!closed && version === loadVersion) viewer.render(<p className="wb-model-status">Could not read this call.</p>);
    });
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
  function viewPayload(next: Payload) { payload = next; render(); }
  function show(next?: ModelCallSelection) {
    selection = next;
    const saved = next?.kind === "saved" ? next : undefined;
    const initial = saved && (saved.entries.findLast(call => call.feature === "Web tool") ?? saved.entries.at(-1));
    selected = initial?.id;
    payload = saved?.payload ?? "Request";
    filter.value = "";
    rounds.replaceChildren(...(saved?.entries.map((call, index) => {
      const suffix = call.feature === "Conversation reply" ? "" : ` · ${call.feature}`;
      return new Option(`${saved.payload} ${index + 1}${suffix}`, call.id);
    }) ?? []));
    rounds.hidden = !saved || (saved.entries.length <= 1 && !saved.entries.some(call => call.feature !== "Conversation reply"));
    rounds.setAttribute("aria-label", saved?.payload ?? "Call round");
    rounds.value = selected ?? "";
    render();
    panel.show();
    void refresh();
  }
  async function clearHistory() {
    clear.disabled = true;
    try {
      await host.clearModelCalls();
      if (!closed) show();
    } catch {
      if (!closed) { error = "Could not clear model calls."; render(); }
    } finally { clear.disabled = false; }
  }
  rounds.addEventListener("change", () => { selected = rounds.value; render(); });
  filter.addEventListener("input", render);
  return { show, close: panel.close };
}

export function showModelCalls(workspace: HTMLElement, selection?: ModelCallSelection) {
  let panel = panels.get(workspace);
  if (!panel) { panel = modelCallsPanel(workspace); panels.set(workspace, panel); }
  panel.show(selection);
}

export function closeModelCalls(workspace: HTMLElement) {
  panels.get(workspace)?.close();
}
