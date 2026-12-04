import { element, iconButton, labelIconButton, setButtonIcon } from "./elements";

export function windowHeading(title: string, close: () => void) {
  const header = element("header", "wb-overlay-header");
  const dismiss = iconButton("Close", "close", close);
  header.append(element("h2", "wb-bar-title", title), dismiss);
  return header;
}

export function fullscreenButton(target: HTMLElement, report: (message: string) => void = console.warn) {
  const control = iconButton("Enter fullscreen", "expand", async () => {
    const owner = target.ownerDocument;
    try {
      if (owner.fullscreenElement === target) {
        await owner.exitFullscreen();
        return;
      }
      target.dataset.fullscreenPending = "";
      owner.addEventListener("fullscreenchange", update);
      await target.requestFullscreen();
      update();
    } catch (error) {
      owner.removeEventListener("fullscreenchange", update);
      report(String(error));
    } finally { delete target.dataset.fullscreenPending; }

    function update() {
      const fullscreen = owner.fullscreenElement === target;
      labelIconButton(control, fullscreen ? "Exit fullscreen" : "Enter fullscreen");
      setButtonIcon(control, fullscreen ? "collapse" : "expand");
      if (!fullscreen) owner.removeEventListener("fullscreenchange", update);
    }
  });
  return control;
}

export function dockableTitleBar(target: HTMLElement, options: {
  close(): void;
  collapse: HTMLButtonElement;
  location: HTMLButtonElement;
  report?(message: string): void;
}) {
  const controls = element("div", "wb-panel-header-actions");
  const fullscreen = fullscreenButton(target, options.report);
  controls.append(options.collapse, options.location, fullscreen, iconButton("Close", "close", options.close));
  return {
    controls,
    fullscreen,
    heading(title: string) {
      const header = element("header", "wb-overlay-header wb-window-titlebar");
      const name = element("h2", "wb-bar-title", title);
      name.title = title;
      header.append(name, controls);
      return header;
    },
    bindTabs(header: HTMLElement, tabs: HTMLElement) {
      header.classList.add("wb-window-titlebar");
      const update = () => tabs.toggleAttribute("data-tab-overflow", tabs.scrollWidth - tabs.clientWidth - tabs.scrollLeft > 2);
      const resize = new ResizeObserver(update);
      const mutations = new MutationObserver(update);
      resize.observe(tabs);
      mutations.observe(tabs, { subtree: true, childList: true, characterData: true });
      function wheel(event: WheelEvent) {
        if (event.deltaX || !event.deltaY || tabs.scrollWidth <= tabs.clientWidth) return;
        const previous = tabs.scrollLeft;
        tabs.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
        if (tabs.scrollLeft !== previous) event.preventDefault();
        update();
      }
      tabs.addEventListener("wheel", wheel, { passive: false });
      tabs.addEventListener("scroll", update);
      update();
      return () => {
        resize.disconnect();
        mutations.disconnect();
        tabs.removeEventListener("wheel", wheel);
        tabs.removeEventListener("scroll", update);
      };
    },
  };
}
