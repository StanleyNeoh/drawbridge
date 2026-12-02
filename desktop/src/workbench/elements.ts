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
