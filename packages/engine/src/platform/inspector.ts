import { element, sheet } from "./dialogs";

// Web pages cannot open the browser's developer tools. Pick the underlying
// element without triggering its action or reading form values and content.
export function inspectElement() {
  if (document.querySelector(".db-inspector")) return;
  const picker = element("div", "", "db-inspector");
  picker.popover = "manual";
  const outline = element("div", "", "db-inspector-outline");
  const prompt = element("span", "Select an element to inspect");
  const cancel = element("button", "Cancel");
  const bar = element("div", "", "db-inspector-bar");
  bar.append(prompt, cancel);
  cancel.setAttribute("aria-label", "Cancel element selection");
  picker.append(outline, bar);
  document.body.append(picker);
  picker.showPopover();
  cancel.focus({ preventScroll: true });

  const close = () => {
    document.removeEventListener("keydown", escape, true);
    picker.remove();
  };
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" && event.key !== "Tab") return;
    event.stopImmediatePropagation();
    if (event.key === "Escape") event.preventDefault();
    close();
  }
  document.addEventListener("keydown", escape, true);
  cancel.onclick = close;

  const target = (event: MouseEvent) => document.elementsFromPoint(event.clientX, event.clientY)
    .find(node => !picker.contains(node));
  picker.onpointermove = event => {
    const node = target(event);
    if (!node || bar.contains(event.target as Node)) return;
    const rect = node.getBoundingClientRect();
    const { left, top, width, height } = rect;
    Object.assign(outline.style, { left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
    prompt.textContent = label(node) + " · " + size(rect);
  };
  picker.onclick = event => {
    event.stopPropagation();
    if (bar.contains(event.target as Node)) return;
    const node = target(event);
    if (!node) return;
    close();
    const style = getComputedStyle(node);
    const modal = sheet("Element details");
    const classes = Array.from(node.classList, value => "." + CSS.escape(value)).join("");
    modal.append(element("code", label(node) + classes),
      element("p", [size(node.getBoundingClientRect()), "Display  " + style.display, "Text  " + style.fontSize + " " + style.fontFamily,
        "Color  " + style.color, "Background  " + style.backgroundColor].join("\n")));
    modal.showModal();
  };
}

function label(node: Element) {
  return node.localName + (node.id ? "#" + CSS.escape(node.id) : "");
}

function size({ width, height }: DOMRect) {
  return Math.round(width) + " × " + Math.round(height) + " px";
}
