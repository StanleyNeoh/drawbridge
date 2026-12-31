import { Body1, Button, Field, Input, Select, Subtitle2, Switch, Tooltip } from "@fluentui/react-components";
import { Info20Regular, Save20Regular } from "@fluentui/react-icons";
import { useState, type FormEvent } from "react";
import { conversationContextLabels, type ConversationContextMode, type NodeKind } from "../../nodes/shared";
import type { ForestSession } from "../../shared/host-contracts";
import { defaultMarkdownSuggestion, markdownSuggestionSettings } from "../../shared/markdown-suggestions";
import { conversationToolSettings, type ToolName } from "../../shared/tool-contracts";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { ipcErrorMessage } from "../ipc-error";

type NodeSettingsHost = Pick<Window["drawbridge"], "researchSettings">;
type NodeSettingsScope = { session: ForestSession; host: NodeSettingsHost };

export function NodeSettings({ kind, session, host, openToolDocumentation }: NodeSettingsScope & {
  kind: NodeKind; openToolDocumentation: (name: ToolName) => void;
}) {
  const tools = conversationToolSettings(kind, session.forest.settings.toolPreferences);
  return <>
    <section className="settings-node-tools" aria-label="Tools">
      <Subtitle2 as="h3">Tools</Subtitle2>
      <div className="settings-tool-rows">
        {tools.map(({ definition, enabled }) => <ToolPreference key={definition.name} kind={kind}
          tool={definition.name} label={definition.label} enabled={enabled} session={session} host={host} openToolDocumentation={openToolDocumentation} />)}
      </div>
    </section>
    <section className="settings-node-context" aria-label="Anchor Context">
      <Subtitle2 as="h3">Anchor Context</Subtitle2>
      {kind === "chat"
        ? <ConversationContext session={session} host={host} />
        : <Body1 as="p">{{ pdf: "Set Anchor Context in each PDF's reader.", markdown: "Whole document", image: "The Model receives the whole Image. When an Anchor is present, a red rectangle marks the selected region." }[kind]}</Body1>}
    </section>
    {kind === "chat" && <ConversationWebSettings session={session} host={host} />}
    {kind === "markdown" ? <MarkdownSuggestion session={session} host={host} /> : undefined}
  </>;
}

function MarkdownSuggestion({ session, host }: NodeSettingsScope) {
  const saved = session.forest.settings.markdownSuggestion ?? defaultMarkdownSuggestion;
  const [mode, setMode] = useState(saved.mode);
  const [before, setBefore] = useState(String(saved.before));
  const [after, setAfter] = useState(String(saved.after));
  const [includeParent, setIncludeParent] = useState(saved.includeParent ?? false);
  const [pending, setPending] = useState(false);
  const [feedback, showFeedback] = useState<FormFeedback>();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = markdownSuggestionSettings.safeParse({ mode, before: Number(before), after: Number(after), includeParent });
    if (!result.success) {
      showFeedback({ text: "Enter whole numbers of zero or more, with at least one character on either side.", intent: "error" });
      return;
    }
    setPending(true);
    showFeedback(undefined);
    try {
      await host.researchSettings(session.sessionId, null, { markdownSuggestion: result.data });
      showFeedback({ text: "Suggestion settings saved.", intent: "success" });
    } catch (error) { showFeedback({ text: ipcErrorMessage(error), intent: "error" }); }
    finally { setPending(false); }
  }
  return <section className="settings-node-context" aria-label="Suggest continuation">
    <Subtitle2 as="h3">Suggest continuation</Subtitle2>
    <TaskForm aria-label="Suggestion settings" onSubmit={save} onChange={() => showFeedback(undefined)}>
      <Field label="Context sent to the Provider" hint={mode === "full"
        ? "Each suggestion sends the entire Markdown document with the cursor marked. Long documents may exceed the Model’s context limit."
        : "Choose how much text to send on each side of the cursor. The default is 800 characters per side."}>
        <Select value={mode} disabled={pending} onChange={(_, { value }) => setMode(value === "full" ? "full" : "window")}>
          <option value="window">Text around the cursor</option>
          <option value="full">Full Markdown document</option>
        </Select>
      </Field>
      {mode === "window" ? <>
        <Field label="Characters before the cursor" required>
          <Input type="number" min={0} step={1} disabled={pending} value={before} onChange={(_, data) => setBefore(data.value)} />
        </Field>
        <Field label="Characters after the cursor" required>
          <Input type="number" min={0} step={1} disabled={pending} value={after} onChange={(_, data) => setAfter(data.value)} />
        </Field>
      </> : undefined}
      <Field hint="For anchored Markdown documents, send the same Anchor Context as a Conversation at that Anchor. This can include messages, attachments, PDF pages or images from the immediate Parent.">
        <Switch label="Include Parent context" checked={includeParent} disabled={pending}
          onChange={(_, data) => setIncludeParent(data.checked)} />
      </Field>
      <FormActions>
        <Button type="submit" appearance="primary" disabledFocusable={pending} icon={<Save20Regular />}>Save suggestion settings</Button>
      </FormActions>
      <FormStatus feedback={feedback} pending={pending ? "Saving suggestion settings…" : undefined} />
    </TaskForm>
  </section>;
}

function ToolPreference({ kind, tool, label, enabled, session, host, openToolDocumentation }: NodeSettingsScope & {
  kind: NodeKind; tool: ToolName; label: string; enabled: boolean; openToolDocumentation: (name: ToolName) => void;
}) {
  const [checked, setChecked] = useState(enabled);
  const [pending, setPending] = useState(false);
  const [feedback, showFeedback] = useState<FormFeedback>();
  async function save(next: boolean) {
    if (pending) return;
    setChecked(next);
    setPending(true);
    showFeedback(undefined);
    try {
      await host.researchSettings(session.sessionId, null, { toolPreferences: { [kind]: { [tool]: next } } });
      showFeedback({ text: "Tool preference saved.", intent: "success" });
    } catch (error) {
      setChecked(!next);
      showFeedback({ text: ipcErrorMessage(error), intent: "error" });
    } finally { setPending(false); }
  }
  return <div className="settings-tool-preference">
    <div className="settings-tool-row">
      <Switch label={label} checked={checked} aria-disabled={pending} onChange={(_, data) => { void save(data.checked); }} />
      <Tooltip content={`About ${label}`} relationship="label">
        <Button type="button" appearance="subtle" size="small" icon={<Info20Regular />} onClick={() => openToolDocumentation(tool)} />
      </Tooltip>
    </div>
    <FormStatus feedback={feedback} pending={pending ? "Saving tool preference…" : undefined} />
  </div>;
}

function ConversationWebSettings({ session, host }: NodeSettingsScope) {
  const [mode, setMode] = useState(session.forest.settings.webSearch ?? "ask");
  const [pending, setPending] = useState(false);
  const [feedback, showFeedback] = useState<FormFeedback>();
  async function save(next: typeof mode) {
    setPending(true);
    showFeedback(undefined);
    try {
      await host.researchSettings(session.sessionId, null, { webSearch: next });
      setMode(next);
      showFeedback({ text: "Web research preference saved.", intent: "success" });
    } catch (error) { showFeedback({ text: ipcErrorMessage(error), intent: "error" }); }
    finally { setPending(false); }
  }
  return <section className="settings-node-context" aria-label="Web research">
    <Field label="Web research in Conversations" hint="Allow DeepSeek to search the web and read URLs. Off overrides any Tree-specific setting.">
      <Select value={mode} disabled={pending} onChange={(_, { value }) => {
        if (value === "ask" || value === "off" || value === "automatic") void save(value);
      }}>
        <option value="ask">Ask for each question</option>
        <option value="automatic">Automatic</option>
        <option value="off">Off</option>
      </Select>
    </Field>
    <FormStatus feedback={feedback} pending={pending ? "Saving web research preference…" : undefined} />
  </section>;
}

function ConversationContext({ session, host }: NodeSettingsScope) {
  const [mode, setMode] = useState<ConversationContextMode>(session.forest.settings.conversationContextMode ?? "full-history");
  const [pending, setPending] = useState(false);
  const [feedback, showFeedback] = useState<FormFeedback>();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    showFeedback(undefined);
    try {
      await host.researchSettings(session.sessionId, null, { conversationContextMode: mode });
      showFeedback({ text: "Anchor Context saved.", intent: "success" });
    } catch (error) { showFeedback({ text: ipcErrorMessage(error), intent: "error" }); }
    finally { setPending(false); }
  }
  return <TaskForm aria-label="Default Conversation Anchor Context" onSubmit={save}>
    <Field label="Conversation Anchor Context">
      <Select value={mode} disabled={pending} onChange={(_, { value }) => {
        if (value === "selected-message" || value === "full-history") setMode(value);
        showFeedback(undefined);
      }}>
        {Object.entries(conversationContextLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
    </Field>
    <FormActions>
      <Button type="submit" appearance="primary" disabledFocusable={pending} icon={<Save20Regular />}>Save Anchor Context</Button>
    </FormActions>
    <FormStatus feedback={feedback} pending={pending ? "Saving Anchor Context…" : undefined} />
  </TaskForm>;
}
