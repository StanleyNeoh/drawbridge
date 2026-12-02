import { mountMarkdown } from "../markdown";
import { mountWorkbench } from "../workbench";
import "./shell.css";

type WorkbenchLayoutRead =
  | { status: "loaded"; layout: object }
  | { status: "missing" | "invalid" };

declare global {
  interface Window {
    drawbridge: {
      loadWorkbenchLayout(): Promise<WorkbenchLayoutRead>;
      saveWorkbenchLayout(layout: object): Promise<void>;
    };
  }
}

const markdownTab = document.querySelector<HTMLButtonElement>("#markdown-tab")!;
const workbenchTab = document.querySelector<HTMLButtonElement>("#workbench-tab")!;
const markdownPanel = document.querySelector<HTMLElement>("#markdown-panel")!;
const workbenchPanel = document.querySelector<HTMLElement>("#workbench-panel")!;
const tabs = [markdownTab, workbenchTab];
const markdown = mountMarkdown(markdownPanel);
let workbench: ReturnType<typeof mountWorkbench> | undefined;
let layout: Promise<WorkbenchLayoutRead> | undefined;

function selectTab(tab: HTMLButtonElement) {
  for (const candidate of tabs) {
    candidate.setAttribute("aria-selected", String(candidate === tab));
    candidate.tabIndex = candidate === tab ? 0 : -1;
  }
  markdownPanel.hidden = tab !== markdownTab;
  workbenchPanel.hidden = tab !== workbenchTab;
  if (tab === workbenchTab) void showWorkbench();
}

async function showWorkbench() {
  if (workbench) return;
  layout ??= window.drawbridge.loadWorkbenchLayout().catch(() => ({ status: "invalid" } as const));
  const saved = await layout;
  if (workbench || workbenchPanel.hidden) return;

  workbenchPanel.replaceChildren();
  workbench = mountWorkbench(workbenchPanel, {
    savedLayout: saved.status === "loaded" ? saved.layout : undefined,
    restoreFailed: saved.status === "invalid",
    saveLayout: (value) => window.drawbridge.saveWorkbenchLayout(value),
    openMarkdown: () => {
      selectTab(markdownTab);
      markdown.focus();
    },
  });
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (event) => {
    const nextIndex = ({
      ArrowLeft: 1 - index,
      ArrowRight: 1 - index,
      Home: 0,
      End: 1,
    } as Record<string, number>)[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    tabs[nextIndex].focus();
    selectTab(tabs[nextIndex]);
  });
}
