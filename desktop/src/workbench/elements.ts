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

export function iconButton(label: string, icon: string, activate: () => void) {
  const control = button(label, activate, "wb-button wb-icon-button");
  control.setAttribute("aria-label", label);
  control.title = label;
  const glyph = element("span", `wb-icon wb-icon-${icon}`);
  glyph.setAttribute("aria-hidden", "true");
  control.replaceChildren(glyph);
  return control;
}
