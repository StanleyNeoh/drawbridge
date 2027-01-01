import { labelIconButton } from "./icon-tooltip";

export { labelIconButton } from "./icon-tooltip";

export function isHtmlElement(node: Element | null): node is HTMLElement {
  // Adopted elements keep the prototype of the window that created them.
  return node?.namespaceURI === "http://www.w3.org/1999/xhtml";
}

export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string, content?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

export function button(label: string, activate: () => void, className = "wb-button") {
  const control = element("button", className, label);
  control.type = "button";
  control.addEventListener("click", activate);
  return control;
}

const iconPaths: Record<string, string> = {
  cloud: "M6 18h12a4.5 4.5 0 1 0-.7-8.94A6.5 6.5 0 0 0 5 10.2 4 4 0 0 0 6 18Z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5l5 5",
  graph: "M6 8v8 M8 7l8 4 M8 17l8-4 M8 6a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M8 18a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M20 12a2 2 0 1 1-4 0a2 2 0 1 1 4 0",
  image: "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1 M3 17l5-5 4 4 5-6 4 4 M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  markdown: "M12 21H5V3h10l4 4v4 M14 3v5h5 M9 12h3 M13 21l1-4 6-6 3 3-6 6z",
  discussion: "M4 4h10v9H8l-4 3V4z M17 8h3v12l-4-3h-6v-1",
  highlighter: "M3 21h7 M6 18l2-4 10-10 3 3-10 10-5 1z M9 13l3 3",
  settings: "M10 3h4l1 3 3 1 3 3v4l-3 3-3 1-1 3h-4l-1-3-3-1-3-3v-4l3-3 3-1z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
  info: "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0 M12 11v6 M12 7h.01",
  close: "M6 6l12 12 M18 6 6 18",
  cancel: "M6 6l12 12 M18 6 6 18",
  check: "M5 12l4 4L19 6",
  save: "M5 3h12l4 4v14H3V5a2 2 0 0 1 2-2z M7 3v6h9V3 M7 21v-7h10v7",
  retry: "M20 11a8 8 0 1 0-2 6 M20 5v6h-6",
  refresh: "M20 8a8 8 0 0 0-13-2L4 9 M4 4v5h5 M4 16a8 8 0 0 0 13 2l3-3 M20 20v-5h-5",
  expand: "M8 5H5v3 M16 5h3v3 M5 16v3h3 M19 16v3h-3",
  collapse: "M4 9h5V4 M20 9h-5V4 M4 15h5v5 M20 15h-5v5",
  "expand-all": "M8 9l4-4 4 4 M8 15l4 4 4-4",
  "collapse-all": "M8 5l4 4 4-4 M8 19l4-4 4 4",
  "arrow-left": "M20 12H4m7-7-7 7 7 7",
  "arrow-right": "M4 12h16m-7-7 7 7-7 7",
  "arrow-up": "M12 20V4m-7 7 7-7 7 7",
  "arrow-down": "M12 4v16m-7-7 7 7 7-7",
  previous: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  "chevron-down": "M5 9l7 7 7-7",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  download: "M12 3v12m-5-5 5 5 5-5 M4 16v5h16v-5",
  upload: "M12 16V4m-5 5 5-5 5 5 M4 16v5h16v-5",
  file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6",
  folder: "M3 6h7l2 3h9v10H3z",
  "folder-open": "M3 19V6h7l2 3h8v3 M3 19l3-7h16l-3 7z",
  edit: "m4 16-1 5 5-1L21 7l-4-4z M14 6l4 4",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7 M14 10v7",
  link: "M10 13l4-4 M8 15l-2 2a3 3 0 1 1-4-4l5-5a3 3 0 0 1 4 0 M16 9l2-2a3 3 0 1 1 4 4l-5 5a3 3 0 0 1-4 0",
  "external-link": "M13 4h7v7 M20 4l-9 9 M11 5H5v14h14v-6",
  message: "M3 5h18v12H9l-6 4z M7 9h10 M7 13h6",
  terminal: "M3 4h18v16H3z M7 8l4 4-4 4 M13 16h4",
  copy: "M8 8h12v13H8z M16 5V3H3v14h2",
  "zoom-in": "M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0 M15 15l6 6 M7 10h6 M10 7v6",
  "zoom-out": "M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0 M15 15l6 6 M7 10h6",
  fit: "M9 4H4v5 M15 4h5v5 M4 15v5h5 M20 15v5h-5 M9 9h6v6H9z",
  region: "M3 7V3h4 M17 3h4v4 M3 17v4h4 M21 17v4h-4 M8 8h8v8H8z",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  debug: "M8 6 6 4m10 2 2-2M7 9h10v6a5 5 0 0 1-10 0z M9 9V8a3 3 0 0 1 6 0v1 M12 12v8M4 10l3 2m10 0 3-2M4 15h3m10 0h3m-16 5 4-2m8 0 4 2",
  "bookmark-remove": "M6 3h12v18l-6-4-6 4z M9 9h6",
  preview: "M2 12s3-6 10-6 10 6 10 6-3 6-10 6-10-6-10-6z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
  split: "M3 5h18v14H3z M12 5v14",
  dock: "M4 5h16v14H4z M14 5v14 M8 12h6 M12 10l2 2-2 2",
  detach: "M11 5H4v15h15v-7 M14 4h6v6 M20 4l-8 8",
  suggest: "M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8z M19 3v4 M17 5h4",
};

export function setButtonIcon(control: HTMLElement, icon: string) {
  if (iconPaths[icon]) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI!, "path");
    path.setAttribute("d", iconPaths[icon]);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.7");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    control.replaceChildren(svg);
    return;
  }
  const glyph = element("span", `wb-icon wb-icon-${icon}`);
  glyph.setAttribute("aria-hidden", "true");
  control.replaceChildren(glyph);
}

export function iconButton(label: string, icon: string, activate: () => void, className = "wb-button wb-icon-button") {
  const control = button("", activate, className);
  labelIconButton(control, label);
  setButtonIcon(control, icon);
  return control;
}
