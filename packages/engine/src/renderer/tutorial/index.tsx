import { Button, Field, Select } from "@fluentui/react-components";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mountFluentSurface } from "../components/fluent/theme";
import { getSelectionMenuPreference, observeSelectionMenuPreference, setSelectionMenuPreference } from "../workbench/selection-menu-preference";
import "./tutorial.css";

const stateKey = "drawbridge.tutorial.v1";
let restart: (() => void) | undefined;
export function restartGuidedTutorial() { restart?.(); }

type TutorialHost = {
  openForest(choice: "sample" | "existing"): Promise<boolean>;
};
function needsTutorial() {
  try { return !["skipped", "completed"].includes(localStorage.getItem(stateKey) ?? ""); }
  catch { return true; }
}
function remember(state: "skipped" | "completed" | "started") {
  try { localStorage.setItem(stateKey, state); return true; }
  catch { return false; }
}

export function mountGuidedTutorial(host: TutorialHost) {
  const root = document.createElement("div");
  root.className = "tutorial-root";
  document.body.append(root);
  const surface = mountFluentSurface(root);
  let visible = needsTutorial();
  let run = 0;
  let lifetime = new AbortController();
  const render = () => surface.render(visible ? <Tutorial key={run} host={host} signal={lifetime.signal}
    onDismiss={() => { lifetime.abort(); visible = false; render(); }} /> : null);
  restart = () => { lifetime.abort(); lifetime = new AbortController(); visible = true; run++; window.focus(); render(); };
  render();
}

const steps = [
  { title: "Explore your Forest", selector: '[aria-label="Research forest"]',
    text: "Open a PDF or Markdown Document in the File Explorer. These are File Nodes in your Forest. Right-click a folder to paste copied files; importing keeps your originals." },
  { title: "Read and select a source", selector: '.wb-reader-scroll, .wb-markdown-panel .cm-content, .wb-markdown-panel .md-preview, [aria-label="Image preview"]',
    text: "Place the cursor in the Markdown editor, select PDF text, or use Select region for a PDF figure or Image. Right-click or press Shift+F10 to open the available actions." },
  { title: "Create connected research", selector: '.wb-reader-scroll, .wb-markdown-panel .cm-content, .wb-markdown-panel .md-preview, [aria-label="Image preview"]',
    text: "Choose Add Markdown document to write a connected Branch Node, or Explain this to start a Conversation. Review its Parent and Anchor before saving. For a whole PDF, right-click the source and add a Markdown Document without an Anchor." },
  { title: "Choose when selection actions appear", selector: '#settings',
    text: "Choose the automatic selection menu timing below. The default waits 500 ms. Right-click and keyboard menu access always work. You can change this again in Settings → Appearance." },
  { title: "Ask a research question", selector: '[aria-label="New chat"]',
    text: "Use New chat or a source selection to open a Conversation. Choose a Provider and Model in Settings → Chat model. Before sending to a changed Provider, review the destination and included context. You can cancel a running request and retry as a new Attempt." },
  { title: "Return to your research", selector: '#documentation',
    text: "Your Forest keeps sources and connected research together. Tabs show when edits are saving or need attention. Reopen the same folder to return. Documentation contains the user guide and Restart guided tutorial." },
] as const;

function Tutorial({ host, signal, onDismiss }: { host: TutorialHost; signal: AbortSignal; onDismiss(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const origin = useRef(document.activeElement);
  const [mode, setMode] = useState<"welcome" | "tour">("welcome");
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [left, setLeft] = useState(false);
  const [target, setTarget] = useState<HTMLElement>();
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number }>();
  const selectionMenu = useSyncExternalStore(observeSelectionMenuPreference, getSelectionMenuPreference);
  useEffect(() => {
    return () => {
      const previous = origin.current;
      if (previous instanceof HTMLElement && previous.isConnected && previous.checkVisibility()) previous.focus();
      else document.querySelector<HTMLButtonElement>("#documentation")?.focus();
    };
  }, []);
  useEffect(() => {
    if (mode === "welcome") dialog.current?.showModal();
    else heading.current?.focus();
  }, [mode, step]);
  useEffect(() => {
    if (mode !== "tour") return;
    function update() {
      const next = [...document.querySelectorAll<HTMLElement>(steps[step]!.selector)]
        .find(node => !node.closest(".tutorial-root") && node.checkVisibility() && node.getBoundingClientRect().width > 0);
      setTarget(next);
      const bounds = next?.getBoundingClientRect();
      const nextRect = bounds && { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
      setRect(previous => JSON.stringify(previous) === JSON.stringify(nextRect) ? previous : nextRect);
    }
    update();
    const interval = window.setInterval(update, 300);
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    return () => {
      clearInterval(interval);
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
    };
  }, [mode, step]);
  const dismiss = (state: "skipped" | "completed" = "skipped") => { remember(state); onDismiss(); };
  async function begin(choice: "sample" | "existing") {
    setBusy(true);
    setFeedback("");
    try {
      const opened = await host.openForest(choice);
      if (signal.aborted) return;
      if (opened) {
        if (!remember("started")) setFeedback("The tutorial can run, but its dismissal may not be remembered on this device.");
        dialog.current?.close();
        setMode("tour");
      } else setFeedback("No Forest opened. Choose a Forest again, try the sample, or skip the tutorial.");
    } catch { if (!signal.aborted) setFeedback("Could not open the Forest. Try again or skip the tutorial."); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  if (mode === "welcome") return <dialog ref={dialog} className="tutorial-welcome" aria-labelledby="tutorial-welcome-title"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <h2 id="tutorial-welcome-title">Learn Drawbridge</h2>
    <p>Follow a short guide to reading sources and creating connected research in a Forest.</p>
    <p>Explore <em>The Wood Wide Web</em> in the sample Forest, or use a Forest of your own. Changes you make during the tutorial are saved, including edits to the sample.</p>
    <p>You can skip now and restart from Documentation. If interrupted, the tutorial starts again from the beginning.</p>
    {feedback ? <p role="status">{feedback}</p> : null}
    <div className="tutorial-actions" aria-busy={busy}>
      <Button appearance="primary" disabled={busy} onClick={() => void begin("sample")}>Use sample Forest</Button>
      <Button disabled={busy} onClick={() => void begin("existing")}>Use existing Forest</Button>
      <Button onClick={() => dismiss()}>Skip tutorial</Button>
    </div>
  </dialog>;
  return <>
    {rect ? <div className="tutorial-spotlight" aria-hidden="true" style={rect} /> : null}
    <section className={"tutorial-guide" + (left ? " tutorial-guide-left" : "")} role="dialog" aria-modal="false"
      aria-label="Guided tutorial" onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); }
      }}>
      <p className="tutorial-progress">Guided tutorial · {step + 1} of {steps.length}</p>
      <h2 tabIndex={-1} ref={heading}>{steps[step]!.title}</h2>
      <p>{steps[step]!.text}</p>
      {step === 3 ? <Field label={{ children: "Show selection menu automatically", htmlFor: "tutorial-selection-menu" }}>
        <Select id="tutorial-selection-menu" value={selectionMenu} onChange={(_, { value }) => {
          if (value === "immediate" || value === "delayed" || value === "off") {
            setFeedback(setSelectionMenuPreference(value) ? "" : "Preference applied for this session. Saving it failed.");
          }
        }}>
          <option value="immediate">Immediately</option><option value="delayed">After 500 ms</option><option value="off">Off</option>
        </Select>
      </Field> : null}
      {!target ? <p role="status">This control is not visible. Open it in this window, continue, or skip the tutorial.</p> : null}
      {feedback ? <p role="status">{feedback}</p> : null}
      <div className="tutorial-actions">
        <Button size="small" disabled={!target} onClick={() => {
          if (!target?.isConnected) return;
          target.scrollIntoView({ block: "nearest" });
          if (!target.matches("button, input, select, textarea, a[href], [tabindex]")) target.tabIndex = -1;
          target.focus();
        }}>Focus highlighted control</Button>
        <Button size="small" onClick={() => setLeft(previous => !previous)}>Move tutorial</Button>
      </div>
      <div className="tutorial-actions">
        <Button size="small" disabled={step === 0} onClick={() => setStep(previous => previous - 1)}>Back</Button>
        <Button size="small" appearance="primary" onClick={() => {
          if (step === steps.length - 1) dismiss("completed");
          else { setFeedback(""); setStep(previous => previous + 1); }
        }}>{step === steps.length - 1 ? "Finish tutorial" : "Next"}</Button>
        <Button size="small" appearance="subtle" onClick={() => dismiss()}>Skip tutorial</Button>
      </div>
      <p className="tutorial-hint">Use the workspace as you follow along. Escape closes this guide when it has focus.</p>
    </section>
  </>;
}
