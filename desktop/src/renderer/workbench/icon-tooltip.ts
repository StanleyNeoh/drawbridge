import "./icon-tooltip.css";

const selector = "button[data-icon-tooltip], [role='button'][data-icon-tooltip], .dv-default-tab-action";

function trigger(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>(selector) : null;
}

function tooltipLabel(button: HTMLElement) {
  return button.dataset.iconTooltip ?? button.getAttribute("aria-label");
}

export function labelIconButton(button: HTMLButtonElement, label: string, tooltip = label) {
  button.setAttribute("aria-label", label);
  button.dataset.iconTooltip = tooltip;
  button.removeAttribute("title");
}

let hovered: HTMLElement | null = null;
let focused: HTMLElement | null = null;
let preferFocus = false;
let active: HTMLElement | null = null;
let tooltip: HTMLDivElement | undefined;
let renderFrame = 0;

function position() {
  if (!tooltip?.matches(":popover-open") || !active) return;
  if (!active.isConnected || !active.getClientRects().length) { hide(); return; }
  const rect = active.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = tooltip;
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.bottom + height + 6 <= window.innerHeight ? rect.bottom + 6 : rect.top - height - 6;
  tooltip.style.left = Math.max(4, Math.min(left, window.innerWidth - width - 4)) + "px";
  tooltip.style.top = Math.max(4, top) + "px";
}

function updateLabel() {
  if (!active || !tooltip) return;
  const label = tooltipLabel(active);
  if (!label || !active.isConnected) { hide(); return; }
  if (tooltip.textContent !== label) tooltip.textContent = label;
  position();
}

const labelObserver = new MutationObserver(updateLabel);

function hide() {
  labelObserver.disconnect();
  tooltip?.hidePopover();
  active = null;
}

function renderTooltip() {
  renderFrame = 0;
  const button = preferFocus ? focused ?? hovered : hovered ?? focused;
  if (button === active) return;
  hide();
  if (!button || !tooltipLabel(button) || !button.getClientRects().length) return;
  if (!tooltip) {
    tooltip = document.createElement("div");
    tooltip.className = "db-icon-tooltip";
    tooltip.popover = "manual";
    tooltip.setAttribute("role", "tooltip");
  }
  const container = button.closest("dialog[open]") ?? document.body;
  container.append(tooltip);
  active = button;
  updateLabel();
  tooltip.showPopover();
  position();
  labelObserver.observe(button, { attributeFilter: ["data-icon-tooltip", "aria-label"] });
}

function update() {
  // Focus can change while another popover is opening. Wait for that transition
  // and combine the pointer and focus events before opening the tooltip.
  if (!renderFrame) renderFrame = requestAnimationFrame(renderTooltip);
}

document.addEventListener("pointerover", event => {
  if (event.pointerType === "touch") return;
  const button = trigger(event.target);
  if (button !== hovered) preferFocus = false;
  hovered = button;
  update();
});
document.addEventListener("pointerout", event => {
  if (event.pointerType === "touch") return;
  const button = trigger(event.relatedTarget);
  if (button !== hovered) preferFocus = false;
  hovered = button;
  update();
});
document.addEventListener("focusin", event => {
  const button = trigger(event.target);
  focused = button?.matches(":focus-visible") ? button : null;
  if (focused) preferFocus = true;
  update();
});
document.addEventListener("focusout", () => { focused = null; update(); });
document.addEventListener("click", event => {
  const button = trigger(event.target);
  if (!button || button !== active) return;
  const label = tooltipLabel(button);
  // A control may be removed, open a modal, or change its action after activation.
  queueMicrotask(() => {
    if (active !== button) return;
    if (!button.isConnected || tooltipLabel(button) === label) hide();
    else updateLabel();
  });
}, true);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  hide();
}, true);
document.addEventListener("scroll", position, true);
window.addEventListener("resize", position);
