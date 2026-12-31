import { Button, Tooltip, useFocusableGroup } from "@fluentui/react-components";
import { CheckmarkCircleFilled, DiamondDismissFilled, DismissRegular, InfoFilled, WarningFilled } from "@fluentui/react-icons";
import { useEffect, useRef } from "react";
import type { DesktopPanels } from "../../../shared/desktop-bridge";
import { mountFluentSurface } from "./theme";
import "./toasts.css";

type Intent = "info" | "success" | "warning" | "error";
type Notification = { id: number; message: string; intent: Intent };
type NativeFocus = Pick<DesktopPanels, "focusedWindow" | "onWindowFocus">;

const pending: Notification[] = [];
const presenters = new Map<string, (notification: Notification) => boolean>();
let nativeFocus: NativeFocus | undefined;
let nextId = 0;
let focusRetry: ReturnType<typeof setTimeout> | undefined;

function showNext() {
  if (!pending.length) return;
  // Query at delivery time so a blur or a focus change cannot leave a stale destination.
  const active = nativeFocus?.focusedWindow();
  if (active != null && presenters.get(active)?.(pending[0])) pending.shift();
}

function onWindowFocus() {
  showNext();
  if (!pending.length || focusRetry) return;
  // Native focus events can arrive before Electron reports the new focused window.
  focusRetry = setTimeout(() => {
    focusRetry = undefined;
    showNext();
  }, 100);
}

export function notify(message: string, intent: Intent = "info") {
  if (!message.trim()) return;
  pending.push({ id: ++nextId, message, intent });
  showNext();
}

export function initializeToasts(focus: NativeFocus) {
  nativeFocus = focus;
  focus.onWindowFocus(onWindowFocus);
  mountToastPresenter(document);
}

export function isActiveWindow(view: Window) {
  return nativeFocus?.focusedWindow() === (view === window ? "" : view.name);
}

export function mountToastPresenter(owner: Document) {
  const view = owner.defaultView!;
  const name = owner === document ? "" : view.name;
  const container = owner.createElement("div");
  container.className = "db-toasts";
  const position = () => (owner.fullscreenElement ?? owner.body).append(container);
  position();
  owner.addEventListener("fullscreenchange", position);
  view.addEventListener("focus", onWindowFocus);
  const surface = mountFluentSurface(container, "db-toast-surface");
  let notification: Notification | undefined;
  function render() { surface.render(<ToastPresenter owner={owner} notification={notification} dismiss={dismiss} />); }
  function dismiss() {
    notification = undefined;
    render();
    showNext();
  }
  presenters.set(name, next => {
    if (notification) return false;
    notification = next;
    render();
    return true;
  });
  render();
  showNext();
  return () => {
    presenters.delete(name);
    owner.removeEventListener("fullscreenchange", position);
    view.removeEventListener("focus", onWindowFocus);
    surface.dispose();
    container.remove();
    showNext();
  };
}

const icons = { info: InfoFilled, success: CheckmarkCircleFilled, warning: WarningFilled, error: DiamondDismissFilled };
const duration = 8000;

function ToastPresenter({ owner, notification, dismiss }: {
  owner: Document; notification?: Notification; dismiss(): void;
}) {
  const region = useRef<HTMLElement>(null);
  // Keep Fluent focus management alive between notifications so disposing a
  // modal can finish restoring accessibility in this window.
  const focusGroup = useFocusableGroup({ tabBehavior: "unlimited" });
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!notification) return;
    const element = region.current!;
    const view = owner.defaultView!;
    let remaining = duration;
    let started = 0;
    let timer: number | undefined;
    let disposed = false;
    const syncTimer = () => {
      if (disposed) return;
      const paused = element.matches(":hover") || element.contains(owner.activeElement);
      if (paused && timer !== undefined) {
        view.clearTimeout(timer);
        timer = undefined;
        remaining -= view.performance.now() - started;
      } else if (!paused && timer === undefined) {
        started = view.performance.now();
        timer = view.setTimeout(dismiss, remaining);
      }
    };
    // At focusout, the next focused element is settled after event dispatch.
    const onFocusOut = () => queueMicrotask(syncTimer);
    element.addEventListener("pointerenter", syncTimer);
    element.addEventListener("pointerleave", syncTimer);
    element.addEventListener("focusin", syncTimer);
    element.addEventListener("focusout", onFocusOut);
    syncTimer();
    return () => {
      disposed = true;
      view.clearTimeout(timer);
      element.removeEventListener("pointerenter", syncTimer);
      element.removeEventListener("pointerleave", syncTimer);
      element.removeEventListener("focusin", syncTimer);
      element.removeEventListener("focusout", onFocusOut);
    };
  }, [owner, notification, dismiss]);

  const Icon = notification && icons[notification.intent];
  return <section {...(notification && focusGroup)} ref={region} aria-label="Notifications" className="db-toast" data-intent={notification?.intent}>
    {Icon && <Icon className="db-toast-icon" aria-hidden="true" />}
    <div role="status" aria-live="polite" aria-atomic="true">
      {notification && <span key={notification.id}>{notification.message}</span>}
    </div>
    {/* A queued notification must not inherit focus from the dismissed button and pause its own timer. */}
    {notification && <Tooltip key={notification.id} content="Dismiss notification" relationship="label">
      <Button appearance="subtle" icon={<DismissRegular />} onFocus={event => {
        const previous = event.relatedTarget;
        returnFocus.current = previous && "focus" in previous ? previous as HTMLElement : null;
      }} onClick={event => {
        if (owner.activeElement === event.currentTarget) returnFocus.current?.focus({ preventScroll: true });
        dismiss();
      }} />
    </Tooltip>}
  </section>;
}
