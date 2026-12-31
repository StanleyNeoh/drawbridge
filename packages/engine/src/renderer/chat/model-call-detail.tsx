import { modelCatalog } from "../../shared/model-catalog";
import { Badge, Button, Select, ToggleButton } from "@fluentui/react-components";
import { useState } from "react";
import { deepSeekUsage } from "../../shared/deepseek-usage";
import { savedConversationCalls, type ModelCall, type ModelCallSummary, type ModelCallUsage, type TrafficBody } from "../../shared/model-calls";
import { mountFluentSurface } from "../components/fluent/theme";
import { workbenchPanel } from "../workbench/workbench-panel";
import { JsonViewer, TextViewer, parseJson } from "./raw-text";
import type { Payload, SavedCallSelection } from "./model-call-selection";
import { finalStreamResponse } from "./final-stream-response";

const savedReadInterval = 400;
const maxSavedReadRetries = 4;
const count = new Intl.NumberFormat();
const clock = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit",
  minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "short" });
const usageFields = [
  ["inputTokens", "Input tokens"], ["outputTokens", "Output tokens"], ["totalTokens", "Total tokens"],
  ["cacheHitTokens", "Cached input tokens"], ["cacheMissTokens", "Uncached input tokens"],
  ["reasoningTokens", "Reasoning tokens"], ["safetyTokens", "Safety review tokens"],
  ["webSearches", "Web searches"], ["fetchedPages", "Fetched pages"], ["imageSearches", "Image searches"],
] as const satisfies ReadonlyArray<readonly [keyof ModelCallUsage, string]>;

export const initiator = (call: ModelCallSummary) => call.initiator ?? call.conversation?.label ?? "User";
export const provider = (call: ModelCallSummary) => call.provider ? modelCatalog[call.provider]?.label ?? "Unknown" : "Unknown";
export const scopeLabel = (call: ModelCallSummary) => call.scope === "app" ? "App-wide" : "Forest";
export const sourceLabel = (call: ModelCallSummary) => call.source === "legacy" ? "Legacy saved data"
  : call.source === "mock" || call.provider === "mock" ? "Local mock" : "Provider request";
export const stamp = (time: number) => Number.isFinite(time) ? clock.format(new Date(time)) : "";

function BinaryPayload({ body }: { body: Extract<TrafficBody, { kind: "binary" }> }) {
  function download(event: React.MouseEvent<HTMLButtonElement>) {
    if (body.base64 === undefined) return;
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
    {body.base64 === undefined ? "· Contents not recorded" : <Button size="small" onClick={download}>Download</Button>}</p>;
}

function WirePayload({ body }: { body: TrafficBody }) {
  if (body.kind === "json") return <JsonViewer data={body.data} />;
  if (body.kind === "text") return <pre className="wb-verbatim" aria-label="Captured text" tabIndex={0}>{body.text}</pre>;
  if (body.kind === "binary") return <BinaryPayload body={body} />;
  return <dl>{body.parts.map(({ name, value }, index) => <div key={index}>
    <dt>{name}</dt><dd>{typeof value === "string" ? value : <BinaryPayload body={value} />}</dd>
  </div>)}</dl>;
}

function Exchange({ record, saved, side }: { record?: ModelCall; saved?: ModelCall; side: Payload }) {
  const [streamView, setStreamView] = useState<"stream" | "final">("stream");
  const response = side === "Response";
  const exchange = response ? record?.response : record?.request;
  const frames = response ? record?.response?.frames : undefined;
  const close = response ? record?.response?.close : undefined;
  const snapshot = record?.snapshot ?? saved?.snapshot;
  const answer = record?.savedText ?? saved?.savedText;
  const text = record?.snapshot?.response ?? saved?.snapshot?.response ?? answer;
  const savedBody = response ? text : snapshot?.body;
  const usingSaved = !exchange?.body && !frames?.length && savedBody !== undefined;
  const usage = record?.usage ?? (snapshot?.provider === "deepseek" && text !== undefined ? deepSeekUsage(parseJson(text)) : undefined);
  const data = response && usingSaved && text !== undefined && answer === undefined ? parseJson(text) : undefined;
  const html = text !== undefined && /^\s*(?:<!doctype html\b|<[a-z][\w-]*(?:\s|\/?>))/i.test(text);
  const stream = response && exchange?.body?.kind === "text" && Object.entries(exchange.headers)
    .some(([name, value]) => name.toLowerCase() === "content-type" && /^text\/event-stream(?:;|$)/i.test(value));
  const final = stream && streamView === "final" && exchange?.body?.kind === "text"
    ? finalStreamResponse(exchange.body.text) : undefined;

  return <>
    <div className="wb-model-exchange">
      {usingSaved ? <Badge appearance="tint" color="warning">Saved copy</Badge>
        : (exchange || (response && record?.error)) && <Badge appearance="tint" color="informative">Captured traffic</Badge>}
      {response && record?.response && <span>{record.transport === "websocket" ? "WebSocket" : `HTTP ${record.response.status}`}
        {record.response.partial ? " · Partial response" : ""}</span>}
      {(snapshot?.partial || (!response && record?.request?.partial)) && <span>Partial capture</span>}
      {!response && record?.request && <span className="wb-model-mono">{record.request.method} {record.request.url}</span>}
    </div>
    {response && record?.error && <p className="wb-model-status" role="status">{record.error}</p>}
    {exchange && Object.keys(exchange.headers).length > 0 && <details className="wb-model-disclosure">
      <summary>Headers</summary><JsonViewer data={exchange.headers} />
    </details>}
    {usage && <details className="wb-model-disclosure">
      <summary>Usage</summary>
      <dl className="wb-model-metadata" aria-label="Usage">{usageFields.map(([key, label]) => usage[key] === undefined ? null
        : <div key={key}><dt>{label}</dt><dd>{count.format(usage[key])}</dd></div>)}</dl>
    </details>}
    {frames?.length ? <><h3>Received frames</h3><JsonViewer data={frames} /></> : null}
    {close && <p>Close {close.code} {close.reason}</p>}
    {stream && <div className="wb-model-side" role="group" aria-label="Response view">
      <ToggleButton size="small" checked={streamView === "stream"} onClick={() => setStreamView("stream")}>Stream</ToggleButton>
      <ToggleButton size="small" checked={streamView === "final"} onClick={() => setStreamView("final")}>Final response</ToggleButton>
    </div>}
    {stream && streamView === "final" ? final !== undefined ? <JsonViewer data={final} />
      : <p className="wb-model-status" role="status">Final response is unavailable for this incomplete or unsupported stream.</p>
      : exchange?.body && <WirePayload body={exchange.body} />}
    {usingSaved && !response && <JsonViewer data={savedBody} />}
    {usingSaved && response && text !== undefined && (data !== undefined ? <JsonViewer data={data} source={text} />
      : html ? <pre className="wb-verbatim" aria-label="Saved text" tabIndex={0}>{text}</pre> : <TextViewer text={text} />)}
    {!exchange?.body && !usingSaved && !frames?.length && <p className="wb-model-status" role="status">{exchange ? "No body captured."
      : response ? "No response captured." : "No request captured."}</p>}
  </>;
}

function Detail({ call, calls, side, record, saved, loading, error, chooseCall, chooseSide, showHistory }: {
  call: ModelCallSummary; calls: ModelCallSummary[]; side: Payload; record?: ModelCall; saved?: ModelCall;
  loading: boolean; error: string; chooseCall(id: string): void; chooseSide(side: Payload): void;
  showHistory(source: HTMLElement): void;
}) {
  const target = call.provider && call.endpoint ? `${provider(call)} · /${call.endpoint}`
    : call.provider ? provider(call) : call.feature;
  return <section className="wb-model-details" aria-label="Call details">
    <header className="wb-model-header">
      <div>
        <h2>{target}</h2>
        <div className="wb-model-request-id">
          <span>Drawbridge request ID</span><code data-testid="traffic-request-id">{call.id}</code>
        </div>
      </div>
      <Button size="small" onClick={event => showHistory(event.currentTarget)}>Show all traffic</Button>
    </header>
    <details className="wb-model-disclosure">
      <summary>Request information</summary>
      <dl className="wb-model-metadata">{([
        ["Provider request ID", record?.providerRequestId], ["Time", stamp(call.startedAt)], ["Status", call.status],
        ["Provider", provider(call)], ["Model", call.model], ["Feature", call.feature],
        ["Initiator", initiator(call)], ["History", scopeLabel(call)], ["Source", sourceLabel(call)],
      ] as const).map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
    <div className="wb-model-payload-controls">
      <div className="wb-model-side" role="group" aria-label="Payload side">
        <ToggleButton size="small" checked={side === "Request"} onClick={() => chooseSide("Request")}>Request</ToggleButton>
        <ToggleButton size="small" checked={side === "Response"} onClick={() => chooseSide("Response")}>Response</ToggleButton>
      </div>
      {calls.length > 1 && <label className="wb-model-rounds">
        <span>Call in Attempt</span>
        <Select size="small" value={call.id} onChange={(_, data) => chooseCall(data.value)}>
          {calls.map((candidate, index) => <option key={candidate.id} value={candidate.id}>
            {index + 1}. {candidate.feature}
          </option>)}
        </Select>
      </label>}
    </div>
    {error && <p className="wb-model-status" role="alert">{error}</p>}
    {loading ? <p className="wb-model-status" role="status">Loading call…</p>
      : <div className="wb-model-payload"><Exchange key={JSON.stringify([call.id, side])} record={record} saved={saved} side={side} /></div>}
  </section>;
}

function callsInAttempt(selected: ModelCallSummary, history: ModelCallSummary[], saved: ModelCall[], attemptId?: string) {
  const ordered = attemptId ? history.filter(call => call.attempt?.id === attemptId)
    .sort((a, b) => a.attempt!.ordinal - b.attempt!.ordinal) : [];
  const captures = new Set(ordered.map(call => call.id));
  const available = new Map(history.map(call => [call.id, call]));
  // Work backward so each saved call stays before the next snapshot and after the preceding shared capture.
  let next = ordered.length;
  for (let index = saved.length - 1; index >= 0; index--) {
    const call = saved[index];
    const existing = ordered.findIndex(candidate => candidate.id === call.id);
    if (existing !== -1) {
      next = existing;
      continue;
    }
    const calledAt = call.snapshot?.calledAt;
    if (calledAt !== undefined && Number.isFinite(calledAt)) {
      const anchor = saved.slice(0, index).findLast(candidate => captures.has(candidate.id));
      const start = anchor ? ordered.findIndex(candidate => candidate.id === anchor.id) + 1 : 0;
      const later = ordered.findIndex((candidate, position) => position >= start && position < next &&
        Number.isFinite(candidate.startedAt) && candidate.startedAt > calledAt);
      if (later !== -1) next = later;
    }
    ordered.splice(next, 0, available.get(call.id) ?? call);
  }
  return ordered.some(call => call.id === selected.id) ? ordered : [selected];
}

export function openTrafficDetail(source: HTMLElement, initial: ModelCallSummary, sessionId: string | undefined,
  selection: SavedCallSelection | undefined, returnFocus: HTMLElement | undefined,
  showHistory: (source: HTMLElement) => void, onClose: () => void) {
  const host = window.drawbridge;
  let closed = false;
  let attemptId = initial.attempt?.id ?? selection?.attemptId;
  const conversation = initial.conversation;
  let version = 0;
  let side = selection?.payload ?? "Request";
  let calls: ModelCallSummary[] = [initial];
  let current = initial;
  let record: ModelCall | undefined;
  let trafficRecord: ModelCall | undefined;
  let history: ModelCallSummary[] = [];
  let savedReadTimer: ReturnType<typeof setTimeout> | undefined;
  let savedReadDelay = 0;
  let failedSavedReads = 0;
  let settledSavedReads = 0;
  let savedAttemptPending = selection?.pending ?? (initial.status === "running" && !!attemptId);
  let auxiliaryFailures = 0;
  let activeAuxiliaryReads = false;
  let savedCalls = selection?.entries ?? [];
  let loading = true;
  let error = "";
  const panel = workbenchPanel(source, {
    title: "Provider traffic details",
    onShow() { surface.refresh(); },
    onClose() {
      closed = true;
      clearTimeout(savedReadTimer);
      release();
      surface.dispose();
      onClose();
    },
  });
  const surface = mountFluentSurface(panel.content, "wb-model-detail-surface");

  function render() {
    surface.render(<Detail call={current} calls={calls} side={side} record={record}
      saved={savedCalls.find(call => call.id === current.id)} loading={loading} error={error}
      chooseSide={next => { side = next; render(); }}
      chooseCall={id => {
        const next = calls.find(call => call.id === id);
        if (!next || next.id === current.id) return;
        current = next;
        record = trafficRecord = undefined;
        error = "";
        loading = true;
        render();
        void refresh();
      }}
      showHistory={showHistory} />);
  }

  async function readSavedAttempt() {
    if (!conversation || !sessionId || initial.scope !== "forest") return;
    const chat = await host.readChat(sessionId, conversation.id);
    for (const { attempt } of chat.turns) {
      if (attemptId && attempt.id !== attemptId) continue;
      const entries = savedConversationCalls(attempt, conversation);
      // Older traffic can be joined by request ID when it has no Attempt attribution.
      if (attemptId || entries.some(call => call.id === initial.id)) return { id: attempt.id, status: attempt.status, entries };
    }
  }

  async function refresh(readTraffic = true) {
    if (closed) return;
    clearTimeout(savedReadTimer);
    if (readTraffic && !savedAttemptPending && !auxiliaryFailures) failedSavedReads = 0;
    const token = ++version;
    const selected = current;
    try {
      let captureFailed = false;
      const selectedRecord = readTraffic ? await host.readModelCall(selected.id, sessionId, initial.scope).catch(() => { captureFailed = true; return trafficRecord; }) : trafficRecord;
      if (closed || token !== version) return;
      // The downloaded legacy record can supply the Saved copy while its Conversation is unavailable.
      if (selectedRecord || trafficRecord?.provenance !== "saved") trafficRecord = selectedRecord;
      if (!captureFailed && !trafficRecord && selected.provenance !== "saved") {
        panel.close();
        return;
      }
      const matched = await readSavedAttempt().catch(() => null);
      if (closed || token !== version) return;
      const pending = matched === null ? savedAttemptPending : matched?.status === "queued" || matched?.status === "running";
      let activeAttempt = false;
      if (pending && attemptId && sessionId) {
        const active = await host.attemptActive(sessionId, attemptId).catch(() => undefined);
        if (closed || token !== version) return;
        if (active === true) { activeAttempt = true; settledSavedReads = 0; }
        else if (active === false || settledSavedReads) settledSavedReads++;
      } else if (!pending) settledSavedReads = 0;
      if (matched === null) {
        failedSavedReads++;
        if (settledSavedReads === 1) failedSavedReads = 1;
        savedAttemptPending = !!pending && settledSavedReads <= maxSavedReadRetries;
        savedReadDelay = savedAttemptPending || failedSavedReads <= maxSavedReadRetries
          ? savedReadInterval * 2 ** Math.min(failedSavedReads - 1, maxSavedReadRetries - 1) : 0;
      } else {
        failedSavedReads = 0;
        savedAttemptPending = !!pending;
        savedReadDelay = savedAttemptPending && settledSavedReads <= maxSavedReadRetries
          ? savedReadInterval * 2 ** Math.max(0, settledSavedReads - 1) : 0;
      }
      const discoveredAttempt = matched && !attemptId;
      // Keep the resolved Attempt and its known copies if a read fails or Retry replaces it.
      if (matched) {
        attemptId = matched.id;
        savedCalls = matched.entries;
      }
      const savedRecord = savedCalls.find(call => call.id === selected.id) ?? (record?.provenance === "saved" ? record : undefined);
      if (!captureFailed && !trafficRecord && !savedRecord && !(matched === null && savedReadDelay)) {
        panel.close();
        return;
      }
      if ((readTraffic || discoveredAttempt) && (attemptId || savedCalls.length > 1)) {
        const latest = await host.listModelCalls(sessionId).catch(() => undefined);
        if (closed || token !== version) return;
        if (latest) history = latest.filter(call => call.scope === initial.scope);
        else captureFailed = true;
      }
      // A downloaded legacy Saved copy is a fallback; a fresh Conversation read
      // supersedes it. Real captured traffic remains the authoritative record.
      record = trafficRecord?.provenance === "saved" ? savedRecord ?? trafficRecord : trafficRecord ?? savedRecord;
      current = record ?? selected;
      calls = callsInAttempt(current, history, savedCalls, attemptId);
      if (activeAuxiliaryReads && !activeAttempt) auxiliaryFailures = 0;
      activeAuxiliaryReads = activeAttempt;
      auxiliaryFailures = captureFailed ? auxiliaryFailures + 1 : 0;
      if (captureFailed && (activeAttempt || auxiliaryFailures <= maxSavedReadRetries)) {
        savedReadDelay = Math.max(savedReadDelay, savedReadInterval * 2 ** Math.min(auxiliaryFailures - 1, maxSavedReadRetries - 1));
      }
      error = captureFailed ? savedReadDelay ? "Some traffic could not be read. Retrying…" : "Some traffic could not be read." : "";
    } catch {
      if (closed || token !== version) return;
      error = "Could not read this request.";
    }
    loading = false;
    render();
    // A cleared capture can finish without a traffic event. Saved reads do not need to reload history.
    if (savedReadDelay) savedReadTimer = setTimeout(() => void refresh(auxiliaryFailures > 0), savedReadDelay);
  }
  const release = host.onModelCallsChanged(() => void refresh());
  render();
  panel.show(returnFocus);
  void refresh();
  return { close: panel.close, scope: initial.scope };
}
