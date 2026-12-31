import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input } from "@fluentui/react-components";
import { OpenRegular } from "@fluentui/react-icons";
import type { ModelCallSummary } from "../../shared/model-calls";
import { mountFluentSurface } from "../components/fluent/theme";
import { DataTable, createDataColumnHelper } from "../table/data-table";
import { workbenchPanel } from "../workbench/workbench-panel";
import { initiator, openTrafficDetail, provider, scopeLabel, sourceLabel, stamp } from "./model-call-detail";
import { diagnosticsCleared, matchesTraffic, type TrafficSelection, type ModelCallSelection, type SavedCallSelection } from "./model-call-selection";

const panels = new WeakMap<HTMLElement, ReturnType<typeof modelCallsPanel>>();
const details = new WeakMap<HTMLElement, Set<ReturnType<typeof openTrafficDetail>>>();
const column = createDataColumnHelper<ModelCallSummary>();
const callId = (call: ModelCallSummary) => call.id;
const tableOptions = { initialState: { sorting: [{ id: "startedAt", desc: true }] } };
const dateFilter = (value: string) => value ? Date.parse(value) : undefined;

function showDetail(workspace: HTMLElement, source: HTMLElement, call: ModelCallSummary, sessionId?: string,
  selection?: SavedCallSelection, returnFocus?: HTMLElement) {
  const windows = details.get(workspace) ?? new Set();
  details.set(workspace, windows);
  const panel = openTrafficDetail(source, call, sessionId, selection, returnFocus,
    trigger => showModelCalls(workspace, undefined, sessionId, trigger, trigger), () => windows.delete(panel));
  windows.add(panel);
}

function modelCallsPanel(workspace: HTMLElement, source: HTMLElement, sessionId?: string) {
  const host = window.drawbridge;
  const panel = workbenchPanel(source, { title: "Provider traffic", tabInBrowser: true, className: "wb-model-calls",
    onShow() { surface.refresh(); },
    onClose() {
      closed = true;
      release();
      surface.dispose();
      panels.delete(workspace);
    },
  });
  const surface = mountFluentSurface(panel.content, "wb-model-history-surface");
  let closed = false;
  let summaries: ModelCallSummary[] = [];
  let selection: TrafficSelection | undefined;
  let refreshVersion = 0;
  let error = "";
  let from = "";
  let to = "";
  let clearScope: "app" | "forest" | undefined;
  let clearing = false;
  let includeAttempts = true;
  let captureBinary = false;
  const release = host.onModelCallsChanged(() => void refresh());

  function inspect(call: ModelCallSummary, focus?: HTMLElement) {
    showDetail(workspace, panel.content, call, sessionId, undefined, focus);
  }

  const columns = column.columns([
    column.accessor("startedAt", { header: "Time", enableColumnFilter: false, enableGlobalFilter: false, sortDescFirst: true,
      cell: ({ cell }) => <time>{stamp(cell.getValue())}</time> }),
    column.accessor("id", { header: "Drawbridge request ID", enableColumnFilter: false, enableSorting: false,
      cell: ({ cell }) => <code className="wb-traffic-id" title={cell.getValue()}>{cell.getValue()}</code> }),
    column.accessor(call => [initiator(call), call.conversation?.id, call.markdownId].filter(Boolean).join(" "), {
      id: "initiator", header: "Initiator", cell: ({ row }) => initiator(row.original),
    }),
    column.accessor(provider, { id: "provider", header: "Provider" }),
    column.accessor(call => call.model ?? "", { id: "model", header: "Model" }),
    column.accessor("feature", { header: "Feature" }),
    column.accessor(call => call.status ?? "", { id: "status", header: "Status" }),
    column.accessor(scopeLabel, { id: "history", header: "History" }),
    column.accessor(sourceLabel, { id: "source", header: "Source" }),
    column.display({ id: "inspect", header: "Details", cell: ({ row }) =>
      <Button size="small" appearance="subtle" icon={<OpenRegular />} data-call-id={row.id}
        aria-label={`Inspect ${initiator(row.original)}`} title="Open request details"
        onClick={event => inspect(row.original, event.currentTarget)} /> }),
  ]);

  function render() {
    const after = dateFilter(from);
    const before = dateFilter(to);
    const heading = selection?.kind === "markdown" ? selection.label : selection?.conversation.label ?? "Request history";
    const tableKey = selection?.kind === "markdown" ? "markdown:" + selection.id
      : selection ? selection.conversation.id + ":" + selection.openedAt : "all";
    const candidates = summaries.filter(call => matchesTraffic(call, selection) &&
      (after === undefined || call.startedAt >= after) && (before === undefined || call.startedAt <= before));
    const clearLabel = clearScope === "forest" ? "Clear Forest history" : "Clear App-wide history";
    surface.render(<>
      <header className="wb-model-history-header">
        <div>
          <h2>{heading}</h2>
          <p className="wb-model-scope">{selection?.kind === "markdown" ? "Requests from this document and Conversations started from it"
            : selection ? "Requests since this Conversation opened"
            : sessionId ? "Current Forest and app-wide requests" : "App-wide requests"}</p>
        </div>
        <div className="wb-model-toolbar">
          {selection && <Button size="small" onClick={event => show(undefined, event.currentTarget)}>Show all traffic</Button>}
          {sessionId && <Button size="small" onClick={() => askToClear("forest")}>Clear Forest history</Button>}
          <Button size="small" onClick={() => askToClear("app")}>Clear App-wide history</Button>
        </div>
      </header>
      <div className="wb-model-toolbar wb-model-dates">
        <Checkbox label={sessionId ? "Save file and audio contents up to 256 KiB in this Forest’s .meta/provider-traffic until switching Forests or quitting"
          : "Save file and audio contents up to 256 KiB in the app profile’s provider-traffic folder until quitting"}
          checked={captureBinary} onChange={(_, data) => {
            void host.binaryCapture(sessionId, data.checked === true).then(() => refresh(), () => {
              error = "Could not change file and audio capture."; render();
            });
          }} />
        <label>From <Input size="small" type="datetime-local" step="0.001" value={from}
          onChange={(_, data) => { from = data.value; render(); }} /></label>
        <label>Through <Input size="small" type="datetime-local" step="0.001" value={to}
          onChange={(_, data) => { to = data.value; render(); }} /></label>
      </div>
      {error && <p className="wb-model-status" role="alert">{error}</p>}
      <div className="wb-model-list">
        <DataTable key={tableKey} label="Provider traffic"
          data={candidates} columns={columns} getRowId={callId} searchLabel="Search Provider traffic"
          emptyMessage="No Provider traffic." noMatchesMessage="No matching requests."
          onRowActivate={inspect} options={tableOptions} />
      </div>
      <Dialog open={!!clearScope} onOpenChange={(_, data) => { if (!data.open && !clearing) dismissClear(); }}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{clearLabel}</DialogTitle>
            <DialogContent>
              {clearScope === "forest" ? <>
                <p>Delete captured Provider traffic in this Forest?</p>
                <Checkbox label="Also remove saved requests and raw responses from all Conversation Attempts"
                  checked={includeAttempts} disabled={clearing} onChange={(_, data) => { includeAttempts = data.checked === true; render(); }} />
                <p>{includeAttempts ? "Questions, answers, citations, Provider names and backups remain. These can contain source material."
                  : "Conversation records will still contain raw requests and responses, which can include source material."}</p>
              </> : "Delete app-wide Provider traffic and captured payloads? Forest records will stay unchanged."}
            </DialogContent>
            <DialogActions>
              <Button disabled={clearing} onClick={dismissClear}>Cancel</Button>
              <Button appearance="primary" disabled={clearing} onClick={() => void confirmClear()}>{clearLabel}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>);
  }

  async function refresh() {
    const version = ++refreshVersion;
    try {
      const [calls, enabled] = await Promise.all([host.listModelCalls(sessionId), host.binaryCapture(sessionId)]);
      if (closed || version !== refreshVersion) return;
      summaries = calls;
      captureBinary = enabled;
      error = "";
      render();
    } catch {
      if (closed || version !== refreshVersion) return;
      error = "Could not load Provider traffic.";
      render();
    }
  }

  function show(next?: TrafficSelection, returnFocus?: HTMLElement) {
    if (next?.kind === "markdown" && (selection?.kind !== "markdown" || selection.id !== next.id)) from = to = "";
    selection = next;
    render();
    panel.show(returnFocus);
    void refresh();
  }
  let clearTrigger: HTMLElement | undefined;
  function askToClear(scope: "app" | "forest") {
    clearTrigger = panel.content.ownerDocument.activeElement as HTMLElement | undefined;
    clearScope = scope;
    includeAttempts = true;
    error = "";
    render();
  }
  function dismissClear() {
    clearScope = undefined;
    render();
    clearTrigger?.focus({ preventScroll: true });
  }
  async function confirmClear() {
    if (!clearScope || clearing) return;
    clearing = true;
    const scope = clearScope;
    render();
    try {
      const purge = scope === "forest" && includeAttempts;
      await host.clearModelCalls(scope, sessionId, purge);
      if (purge) {
        workspace.dispatchEvent(new Event(diagnosticsCleared));
        for (const detail of details.get(workspace) ?? []) if (detail.scope === "forest") detail.close();
      }
      if (!closed) await refresh();
    } catch (reason) {
      error = scope === "forest" ? "Could not clear Forest history. " + (reason instanceof Error ? reason.message : "")
        : "Could not clear App-wide history.";
    } finally {
      clearing = false;
      if (!closed) dismissClear();
    }
  }
  return { show, close: panel.close };
}

export function showModelCalls(workspace: HTMLElement, selection?: ModelCallSelection, sessionId?: string,
  returnFocus?: HTMLElement, source = workspace) {
  if (selection?.kind === "saved") {
    showDetail(workspace, source, selection.call, sessionId, selection, returnFocus);
    return;
  }
  let panel = panels.get(workspace);
  if (!panel) { panel = modelCallsPanel(workspace, source, sessionId); panels.set(workspace, panel); }
  panel.show(selection, returnFocus);
}

export function closeModelCalls(workspace: HTMLElement) {
  panels.get(workspace)?.close();
  for (const panel of details.get(workspace) ?? []) panel.close();
}
