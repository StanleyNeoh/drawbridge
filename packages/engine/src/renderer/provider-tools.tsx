import { Tab, TabList } from "@fluentui/react-components";
import { DocumentText20Regular, Folder20Regular, GlobeSearch20Regular, Mic20Regular, Speaker220Regular } from "@fluentui/react-icons";
import type { MediaRequest } from "../shared/model-media";
import { mountFluentSurface } from "./components/fluent/theme";
import { ToolPage, type ToolView } from "./provider-tool-page";
import type { MediaApi } from "./reader/media-tools";
import { element } from "./workbench/elements";
import { workbenchPanel } from "./workbench/workbench-panel";

const pages = [
  { id: "store", label: "Store", icon: Folder20Regular },
  { id: "ocr", label: "OCR", icon: DocumentText20Regular },
  { id: "transcribe", label: "Audio transcription", icon: Mic20Regular },
  { id: "speak", label: "Text to speech", icon: Speaker220Regular },
  { id: "web", label: "Web research", icon: GlobeSearch20Regular },
] as const;

export type ProviderToolPage = typeof pages[number]["id"];
export type OcrRequest = Extract<MediaRequest, { kind: "ocr" }>;

export function providerTools(workspace: HTMLElement, session?: string, api?: MediaApi) {
  let current: ReturnType<typeof createWindow> | undefined;

  function createWindow() {
    let closed = false;
    let selected: ProviderToolPage = "store";
    const loading = new Map<ProviderToolPage, Promise<ToolView | undefined>>();
    const panel = workbenchPanel(workspace, {
      title: "Provider", className: "wb-provider-tools",
      onShow() {
        navigation.refresh();
        for (const { surface } of views.values()) surface.refresh();
      },
      onClose() {
        closed = true;
        current = undefined;
        navigation.dispose();
        for (const { surface, tool } of views.values()) {
          tool?.dispose();
          surface.dispose();
        }
      },
    });
    const layout = element("div", "wb-provider-tools-layout");
    const nav = element("div", "wb-provider-tools-sidebar");
    const body = element("div", "wb-provider-tools-body");
    layout.append(nav, body);
    panel.content.append(layout);
    const navigation = mountFluentSurface(nav);
    const views = new Map(pages.map(({ id, label, icon }) => {
      const page = element("section");
      page.id = panel.id + "-" + id;
      page.setAttribute("role", "tabpanel");
      page.setAttribute("aria-labelledby", page.id + "-tab");
      body.append(page);
      return [id, { label, icon, page, surface: mountFluentSurface(page), tool: undefined as ToolView | undefined }];
    }));

    // A detached panel lives in another document, where the main window's
    // Tabster instance cannot maintain roving focus for this vertical list.
    nav.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const tabs = Array.from(nav.querySelectorAll<HTMLElement>('[role="tab"]'));
      const index = tabs.findIndex(tab => tab === nav.ownerDocument.activeElement);
      if (index < 0) return;
      const next = event.key === "ArrowDown" ? (index + 1) % tabs.length
        : event.key === "ArrowUp" ? (index + tabs.length - 1) % tabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : undefined;
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      void select(pages[next].id);
      tabs[next].focus();
    }, true);

    function select(id: ProviderToolPage) {
      selected = id;
      navigation.render(<TabList size="small" vertical selectTabOnFocus selectedValue={id} aria-label="Provider"
        onTabSelect={(_, data) => {
          const page = pages.find(page => page.id === data.value);
          if (page) void select(page.id);
        }}>
        {Array.from(views, ([key, { label, icon: Icon, page }]) =>
          <Tab key={key} value={key} tabIndex={key === selected ? 0 : -1} id={page.id + "-tab"} aria-controls={page.id} icon={<Icon />}>{label}</Tab>)}
      </TabList>);
      for (const [key, { page }] of views) page.hidden = key !== id;
      return load(id);
    }

    function load(id: ProviderToolPage) {
      const view = views.get(id)!;
      if (view.tool) return Promise.resolve(view.tool);
      const pending = loading.get(id);
      if (pending) return pending;
      const { label, surface } = view;
      if (id === "store") {
        const next: Promise<ToolView | undefined> = import("./model-files").then(({ mountProviderStore }) => {
          if (closed) return undefined;
          surface.dispose();
          const store = mountProviderStore(panel.content, view.page, panel.id, session);
          view.surface = { ...surface, refresh: store.refresh, dispose: () => {} };
          view.tool = store;
          return store;
        }).finally(() => loading.delete(id));
        loading.set(id, next);
        return next;
      }
      if (!session || !api) {
        surface.render(<ToolPage title={label} feedback={{ text: "Open a Forest to use this tool.", intent: "info" }} />);
        return Promise.resolve(undefined);
      }
      surface.render(<ToolPage title={label} pending="Loading Provider tool…" />);
      const next = mountPage(id, surface).then(tool => {
        view.tool = tool;
        return tool;
      }).catch(() => {
        if (!closed) surface.render(<ToolPage title={label} feedback={{
          text: "Could not load this Provider tool. Reselect the tab to retry.", intent: "error",
        }} />);
        return undefined;
      }).finally(() => loading.delete(id));
      loading.set(id, next);
      return next;
    }

    async function mountPage(id: ProviderToolPage, surface: ReturnType<typeof mountFluentSurface>): Promise<ToolView | undefined> {
      if (!session || !api || id === "store") return;
      if (id === "web") {
        const { mountWebResearch } = await import("./web-research");
        if (!closed) return mountWebResearch(surface, session);
        return;
      }
      const { mountSpeechPage, mountTextPage } = await import("./reader/media-tools");
      if (closed) return;
      return id === "speak" ? mountSpeechPage(surface, api) : mountTextPage(surface, api, id);
    }

    return {
      close: panel.close,
      show(page?: ProviderToolPage, request?: OcrRequest, returnFocus?: HTMLElement) {
        const view = select(page ?? selected);
        panel.show(returnFocus);
        if (request) void view.then(tool => { if (!closed) return tool?.run?.(request); });
      },
    };
  }

  return {
    show(page?: ProviderToolPage, request?: OcrRequest, returnFocus?: HTMLElement) {
      (current ??= createWindow()).show(page, request, returnFocus);
    },
    close() { current?.close(); },
  };
}
