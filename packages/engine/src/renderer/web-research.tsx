import { Button, Field, Input, Select, Text } from "@fluentui/react-components";
import type { WebResearchRecord, WebResearchRequest } from "../shared/web-research";
import { FormActions, TaskForm, type FormFeedback } from "./components/fluent/form";
import { CancelToolRequest, ToolPage, ToolResult, toolError, type ToolSurface } from "./provider-tool-page";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const date = (time: string) => dateTime.format(new Date(time));

export function mountWebResearch(surface: ToolSurface, session: string) {
  const host = window.drawbridge;
  let query = "";
  let url = "";
  let saved: Awaited<ReturnType<typeof host.listWebResearch>> = [];
  let savedSelection = "";
  let record: WebResearchRecord | undefined;
  let feedback: FormFeedback | undefined;
  let pending: { id: string; kind: WebResearchRequest["kind"] } | undefined;
  let closed = false;
  let selection = 0;
  let historyRefresh = 0;

  function render() {
    const result = record;
    surface.render(<ToolPage title="Web research"
      pending={pending && (pending.kind === "search" ? "Searching…" : "Fetching…")} feedback={feedback}
      result={result ? <ResearchResult record={result} pending={!!pending}
        open={address => void host.openWebResearchSource(session, result.id, address).catch(reportError)}
        fetch={address => void run({ kind: "fetch", url: address, searchId: result.id })} /> : undefined}>
      <Text>Search or fetch a page through the selected Provider. Results are saved in this Forest.</Text>
      <div className="wb-web-forms">
        <TaskForm pending={pending?.kind === "search"} onSubmit={event => {
          event.preventDefault();
          void run({ kind: "search", query });
        }}>
          <Field label="Search query" required>
            <Input value={query} onChange={(_, data) => { query = data.value; render(); }} />
          </Field>
          <Button appearance="primary" type="submit" disabled={!!pending}>Search</Button>
        </TaskForm>
        <TaskForm pending={pending?.kind === "fetch"} onSubmit={event => {
          event.preventDefault();
          void run({ kind: "fetch", url });
        }}>
          <Field label="Page URL" required>
            <Input type="url" maxLength={8192} value={url} onChange={(_, data) => { url = data.value; render(); }} />
          </Field>
          <Button appearance="primary" type="submit" disabled={!!pending}>Fetch</Button>
        </TaskForm>
      </div>
      {pending ? <FormActions><CancelToolRequest onClick={() => cancelRequest("Web research canceled.")} /></FormActions> : undefined}
      <Field label="Saved web research">
        <Select value={savedSelection} onChange={(_, data) => void readRecord(data.value)}>
          <option value="">Select a saved request</option>
          {saved.map(item => <option key={item.id} value={item.id}>
            {item.kind === "search" ? "Search" : "Fetch"} · {item.label} · {date(item.completedAt)}
          </option>)}
        </Select>
      </Field>
    </ToolPage>);
  }

  function reportError(error: unknown) {
    if (closed) return;
    feedback = toolError(error);
    render();
  }

  function cancelRequest(message?: string) {
    if (!pending) return;
    const { id } = pending;
    pending = undefined;
    if (message) {
      feedback = { text: message, intent: "info" };
      render();
    }
    void host.cancelWebResearch(session, id).catch(() => undefined);
  }

  async function refreshHistory(selected?: string) {
    const ticket = ++historyRefresh;
    const items = await host.listWebResearch(session);
    if (closed || ticket !== historyRefresh) return;
    saved = items;
    if (selected) savedSelection = selected;
    render();
  }

  async function run(request: WebResearchRequest) {
    if (pending || closed) return;
    const id = crypto.randomUUID();
    pending = { id, kind: request.kind };
    selection += 1;
    feedback = undefined;
    render();
    try {
      const account = await host.getModelFilesAccount();
      if (pending?.id !== id || closed) return;
      if (!account.available) throw new Error("Configure the selected Provider in Settings to use web research.");
      const next = await host.runWebResearch(session, account.revision, id, request);
      if (pending?.id !== id || closed) return;
      selection += 1;
      record = next;
      feedback = { text: "Saved to the Forest.", intent: "success" };
      await refreshHistory(next.id);
    } catch (error) {
      if (pending?.id === id) feedback = toolError(error);
    } finally {
      if (pending?.id === id) {
        pending = undefined;
        render();
      }
    }
  }

  async function readRecord(id: string) {
    const ticket = ++selection;
    savedSelection = id;
    render();
    if (!id) return;
    try {
      const next = await host.readWebResearch(session, id);
      if (closed || ticket !== selection) return;
      record = next;
      feedback = undefined;
      render();
    } catch (error) {
      if (ticket === selection) reportError(error);
    }
  }

  render();
  void refreshHistory().catch(reportError);
  return { dispose() { closed = true; cancelRequest(); } };
}

function ResearchResult({ record, pending, open, fetch }: {
  record: WebResearchRecord; pending: boolean; open(address: string): void; fetch(address: string): void;
}) {
  const heading = record.kind === "search" ? "Results for “" + record.query + "”" : record.title || "Fetched page";
  return <ToolResult title="Web research result" heading={heading}>
    <Text size={200}><time dateTime={new Date(record.completedAt).toISOString()}>{date(record.completedAt)}</time></Text>
    {record.kind === "search" ? record.hits.length ? <ul className="wb-web-hits">
      {record.hits.map((hit, index) => <li key={hit.url + ":" + index} className="wb-web-hit">
        <Text as="h4" size={300} weight="semibold">{hit.title || hit.url}</Text>
        <WebSource address={hit.url} open={open}>
          <Button size="small" disabled={pending} onClick={() => fetch(hit.url)}>Fetch page</Button>
        </WebSource>
        <Text as="p">{hit.snippet || hit.summary}</Text>
      </li>)}
    </ul> : <Text>No results.</Text> : <>
      <WebSource address={record.url} open={open} />
      {record.search ? <Text>Found with “{record.search.query}”</Text> : undefined}
      <Text as="h4" size={300} weight="semibold">Fetched Markdown</Text>
      <pre>{record.markdown}</pre>
    </>}
  </ToolResult>;
}

function WebSource({ address, open, children }: {
  address: string; open(address: string): void; children?: React.ReactNode;
}) {
  return <>
    <Text size={200}>{address}</Text>
    <FormActions>
      <Button size="small" onClick={() => open(address)}>Open source</Button>
      {children}
    </FormActions>
  </>;
}
