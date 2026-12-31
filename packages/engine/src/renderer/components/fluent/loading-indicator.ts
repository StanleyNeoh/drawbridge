import "./loading-indicator.css";
import { createElement } from "react";

/** React counterpart using the same accessible, reduced-motion-aware circle. */
export function LoadingIndicator({ label }: { label: string }) {
  return createElement("span", { className: "db-loading-indicator", role: "status", "aria-label": label, title: label });
}

/** Shared indeterminate progress feedback for background work. */
export function loadingIndicator(label: string) {
  const indicator = document.createElement("span");
  indicator.className = "db-loading-indicator";
  indicator.setAttribute("role", "status");
  indicator.setAttribute("aria-label", label);
  indicator.title = label;
  return indicator;
}
