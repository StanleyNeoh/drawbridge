import type { MediaRequest } from "../shared/model-media";
import { mountSpeechPage, mountTextPage, type MediaApi } from "./reader/media-tools";
import { mountWebResearch } from "./web-research";
import { button, element } from "./workbench/elements";
import { workbenchPanel } from "./workbench/workbench-panel";
import "./provider-tools.css";

const pages = [
  { id: "ocr", label: "OCR" },
  { id: "transcribe", label: "Audio transcription" },
  { id: "speak", label: "Text to speech" },
  { id: "web", label: "Web research" },
] as const;

export type ProviderToolPage = typeof pages[number]["id"];
type OcrRequest = Extract<MediaRequest, { kind: "ocr" }>;

export function providerTools(workspace: HTMLElement, session: string, api: MediaApi) {
  let current: ReturnType<typeof createWindow> | undefined;

  function createWindow() {
    const panel = workbenchPanel(workspace, { title: "Provider tools", className: "wb-provider-tools", placement: "right",
      onClose() {
        current = undefined;
        ocr.dispose();
        transcription.dispose();
        speech.dispose();
        web?.dispose();
      },
    });
    const layout = element("div", "wb-provider-tools-layout");
    const navigation = element("nav", "wb-provider-tools-nav");
    navigation.setAttribute("role", "tablist");
    navigation.setAttribute("aria-label", "Provider tools");
    navigation.setAttribute("aria-orientation", "vertical");
    layout.append(navigation);
    panel.content.append(layout);
    const views = new Map(pages.map(({ id, label }, index) => {
      const page = element("section", "wb-provider-tool-page");
      page.id = `${panel.id}-${id}`;
      page.setAttribute("role", "tabpanel");
      const tab = button(label, () => select(id));
      tab.id = `${page.id}-tab`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", page.id);
      page.setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("keydown", event => {
        const next = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1
          : event.key === "ArrowUp" ? (index + pages.length - 1) % pages.length
          : event.key === "ArrowDown" ? (index + 1) % pages.length : undefined;
        if (next === undefined) return;
        event.preventDefault();
        const target = pages[next].id;
        select(target);
        views.get(target)!.tab.focus();
      });
      navigation.append(tab);
      layout.append(page);
      return [id, { tab, page }] as const;
    }));
    const page = (id: ProviderToolPage) => views.get(id)!.page;
    const ocr = mountTextPage(page("ocr"), api, "ocr");
    const transcription = mountTextPage(page("transcribe"), api, "transcribe");
    const speech = mountSpeechPage(page("speak"), api);
    let web: ReturnType<typeof mountWebResearch> | undefined;
    select("ocr");

    function select(id: ProviderToolPage) {
      for (const [key, { tab, page }] of views) {
        const active = key === id;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        page.hidden = !active;
      }
      if (id === "web") web ??= mountWebResearch(page("web"), session);
    }

    return {
      close: panel.close,
      show(page?: ProviderToolPage, request?: OcrRequest) {
        if (page) select(page);
        panel.show();
        if (request) void ocr.run(request);
      },
    };
  }

  return {
    show(page?: ProviderToolPage, request?: OcrRequest) { (current ??= createWindow()).show(page, request); },
    close() { current?.close(); },
  };
}
