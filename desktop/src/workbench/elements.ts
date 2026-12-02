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

const discoveryPaths: Record<string, string> = {
  search: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5l5 5",
  graph: "M6 8v8 M8 7l8 4 M8 17l8-4 M8 6a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M8 18a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M20 12a2 2 0 1 1-4 0a2 2 0 1 1 4 0",
};

export function iconButton(label: string, icon: string, activate: () => void) {
  const control = button(label, activate, "wb-button wb-icon-button");
  control.setAttribute("aria-label", label);
  control.title = label;
  if (discoveryPaths[icon]) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI!, "path");
    path.setAttribute("d", discoveryPaths[icon]);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.7");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    control.replaceChildren(svg);
    return control;
  }
  const glyph = element("span", `wb-icon wb-icon-${icon}`);
  glyph.setAttribute("aria-hidden", "true");
  control.replaceChildren(glyph);
  return control;
}
