import { Button, Field, NavDrawer, NavDrawerBody, NavItem, NavSectionHeader, Select, Switch, Title2 } from "@fluentui/react-components";
import {
  Chat20Regular, Cloud20Regular, Color20Regular, Document20Regular, DocumentPdf20Regular, Image20Regular, Keyboard20Regular, SettingsChat20Regular,
} from "@fluentui/react-icons";
import { useState, useSyncExternalStore } from "react";
import { isNodeKind, nodeDefinitions, type NodeKind } from "../../nodes/shared";
import type { ForestSession } from "../../shared/host-contracts";
import type { ToolName } from "../../shared/tool-contracts";
import { FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { mountFluentSurface, setAppearance, useAppearance } from "../components/fluent/theme";
import { workbenchPanel } from "../workbench/workbench-panel";
import { ModelSettings } from "./model";
import { NodeSettings } from "./tools";
import { getSelectionMenuPreference, observeSelectionMenuPreference, setSelectionMenuPreference } from "../workbench/selection-menu-preference";
import { ShortcutSettings } from "./shortcuts";
import { consent, observeConsent, optedIn } from "../../platform/diagnostics";
import "./settings.css";

type SettingsHost = Pick<Window["drawbridge"], "getModel" | "setModel" | "clearModelKey" | "refreshForest" | "researchSettings">;
type SettingsPage = "appearance" | "model" | "shortcuts" | "privacy" | NodeKind;
const nodeKinds = Object.keys(nodeDefinitions).filter(isNodeKind);
const nodeIcons = { chat: Chat20Regular, markdown: Document20Regular, pdf: DocumentPdf20Regular, image: Image20Regular };

export function mountSettings(host: SettingsHost, openToolDocumentation: (name: ToolName) => void, activeDockOwner: () => HTMLElement) {
  let sessionId: string | undefined;
  let session: ForestSession | undefined;
  let forestFeedback: FormFeedback | undefined;
  let selected: SettingsPage = "appearance";
  let panel: ReturnType<typeof workbenchPanel> | undefined;
  let surface: ReturnType<typeof mountFluentSurface> | undefined;
  const render = () => surface?.render(<Settings host={host} session={session} forestFeedback={forestFeedback}
    selected={selected} select={page => { selected = page; render(); }} openToolDocumentation={openToolDocumentation} />);
  async function loadForest() {
    const id = sessionId;
    const target = surface;
    session = undefined;
    forestFeedback = undefined;
    render();
    if (!id || !target) return;
    try {
      const next = await host.refreshForest(id);
      if (target === surface && id === sessionId) session = next;
    } catch {
      if (target === surface && id === sessionId) {
        forestFeedback = { text: "Could not load Forest Node settings. Reopen Settings to try again.", intent: "error" };
      }
    }
    if (target === surface && id === sessionId) render();
  }
  return {
    setSession(next?: string) {
      if (next === sessionId) return;
      sessionId = next;
      if (!next && isNodeKind(selected)) selected = "appearance";
      void loadForest();
    },
    show(workspace: HTMLElement) {
      if (!panel) {
        panel = workbenchPanel(workspace, {
          title: "Settings", className: "wb-settings", dockTo: activeDockOwner,
          onShow() { surface?.refresh(); },
          onClose() { surface?.dispose(); surface = undefined; panel = undefined; },
        });
        surface = mountFluentSurface(panel.content, "settings-frame");
        void loadForest();
      }
      panel.show();
    },
    moveTo(workspace: HTMLElement) { panel?.moveTo(workspace); },
  };
}

function Settings({ host, session, forestFeedback, selected, select, openToolDocumentation }: { host: SettingsHost; session?: ForestSession;
  forestFeedback?: FormFeedback; selected: SettingsPage; select: (page: SettingsPage) => void;
  openToolDocumentation: (name: ToolName) => void }) {
  const page = !session && isNodeKind(selected) ? "appearance" : selected;
  return <>
    <NavDrawer type="inline" open density="small" tabbable aria-label="Settings pages" className="settings-navigation"
      selectedValue={page}>
      <NavDrawerBody className="settings-navigation-body">
        <NavSectionHeader>Application</NavSectionHeader>
        <NavItem value="appearance" onClick={() => select("appearance")} aria-controls="theme-settings" icon={<Color20Regular />}>Appearance</NavItem>
        <NavItem value="privacy" onClick={() => select("privacy")} aria-controls="cloud-settings" icon={<Cloud20Regular />}>Cloud &amp; privacy</NavItem>
        <NavItem value="shortcuts" onClick={() => select("shortcuts")} aria-controls="shortcut-settings" icon={<Keyboard20Regular />}>Keyboard shortcuts</NavItem>
        <NavSectionHeader>Research</NavSectionHeader>
        <NavItem value="model" onClick={() => select("model")} aria-controls="provider-settings" icon={<SettingsChat20Regular />}>Chat model</NavItem>
        {session ? <>
          <NavSectionHeader>Forest Nodes</NavSectionHeader>
          {nodeKinds.map(kind => {
            const Icon = nodeIcons[kind];
            return <NavItem key={kind} value={kind} onClick={() => select(kind)} aria-controls={`settings-node-${kind}`} icon={<Icon />}>
              {nodeDefinitions[kind].label}
            </NavItem>;
          })}
        </> : undefined}
      </NavDrawerBody>
    </NavDrawer>
    <div className="settings-pages">
      {forestFeedback ? <FormStatus feedback={forestFeedback} /> : undefined}
      <section className="settings-page" id="theme-settings" aria-labelledby="theme-heading" hidden={page !== "appearance"}>
        <Title2 as="h2" id="theme-heading">Appearance</Title2>
        <AppearanceSettings />
      </section>
      <section className="settings-page" id="cloud-settings" aria-labelledby="cloud-heading" hidden={page !== "privacy"}>
        <Title2 as="h2" id="cloud-heading">Cloud &amp; privacy</Title2>
        <CloudPrivacySettings />
      </section>
      <section className="settings-page" id="shortcut-settings" aria-labelledby="shortcut-heading" hidden={page !== "shortcuts"}>
        <Title2 as="h2" id="shortcut-heading">Keyboard shortcuts</Title2>
        <ShortcutSettings />
      </section>
      <section className="settings-page" id="provider-settings" aria-labelledby="provider-heading" hidden={page !== "model"}>
        <Title2 as="h2" id="provider-heading">Chat model</Title2>
        <ModelSettings host={host} visible={page === "model"} />
      </section>
      {session ? nodeKinds.map(kind => (
        <section key={session.sessionId + kind} id={`settings-node-${kind}`} className="settings-page"
          aria-labelledby={`settings-node-${kind}-heading`} hidden={page !== kind}>
          <Title2 as="h2" id={`settings-node-${kind}-heading`}>{nodeDefinitions[kind].label}</Title2>
          <NodeSettings kind={kind} session={session} host={host} openToolDocumentation={openToolDocumentation} />
        </section>
      )) : undefined}
    </div>
  </>;
}

function CloudPrivacySettings() {
  const enabled = useSyncExternalStore(observeConsent, optedIn);
  const [failed, report] = useState(false);
  return <>
    <p>Your usage group determines which AI models and hosted storage you can use. Local Forests and Local mock work without an account.</p>
    <div><Button onClick={() => window.dispatchEvent(new Event("drawbridge:cloud"))}>Open Drawbridge Cloud</Button></div>
    <Switch label="Share usage statistics" checked={enabled} onChange={(_, data) => report(!consent(data.checked))} />
    <p>Share feature names, success and failure counts, platform, app version and a random installation ID.
      Drawbridge keeps usage data for 30 days and may publish aggregate activity counts.
      Turning this off stops collection and removes the ID from this device.</p>
    {failed && <p role="alert">Could not save your preference. Usage sharing is off.</p>}
    <p>Local diagnostics record operations and errors on this device. You can review, clear or send a report independently of usage sharing.</p>
    <div><Button onClick={() => window.dispatchEvent(new Event("drawbridge:diagnostics"))}>Review diagnostics</Button></div>
  </>;
}

function AppearanceSettings() {
  const appearance = useAppearance();
  const selectionMenu = useSyncExternalStore(observeSelectionMenuPreference, getSelectionMenuPreference);
  const [feedback, showFeedback] = useState<FormFeedback>();
  return <TaskForm aria-label="Appearance preferences">
    <Field label={{ children: "Color theme", htmlFor: "theme" }} hint="Applies to Drawbridge across all windows.">
      <Select id="theme" value={appearance} onChange={(_, { value }) => {
        if (value === "light" || value === "dark") {
          showFeedback(setAppearance(value) ? undefined
            : { text: "Theme applied for this session. Saving the preference failed.", intent: "error" });
        }
      }}>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Select>
    </Field>
    <Field label={{ children: "Show selection menu automatically", htmlFor: "selection-menu" }}
      hint="For PDF and Conversation text or image regions. In Markdown, use right-click or Shift+F10 at the cursor.">
      <Select id="selection-menu" value={selectionMenu} onChange={(_, { value }) => {
        if (value === "immediate" || value === "delayed" || value === "off") {
          showFeedback(setSelectionMenuPreference(value) ? undefined
            : { text: "Selection menu preference applied for this session. Saving the preference failed.", intent: "error" });
        }
      }}>
        <option value="immediate">Immediately</option>
        <option value="delayed">After 500 ms</option>
        <option value="off">Off</option>
      </Select>
    </Field>
    <FormStatus feedback={feedback} />
  </TaskForm>;
}
