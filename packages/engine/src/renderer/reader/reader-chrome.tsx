import { Button, ToggleButton, Tooltip, type ButtonProps } from "@fluentui/react-components";
import type { ComponentPropsWithoutRef } from "react";
import { useSyncExternalStore } from "react";
import { observeShortcuts, shortcutSnapshot, shortcutDescription, type ShortcutAction } from "../workbench/shortcuts";
import "./reader-chrome.css";

type ReaderActionProps = Pick<ComponentPropsWithoutRef<"button">, "onClick" | "onPointerDown" | "disabled" | "children"> & {
  icon: ButtonProps["icon"];
  label: string;
  tooltip?: string;
  shortcut?: ShortcutAction;
  checked?: boolean;
};

export function ReaderAction({ label, tooltip = label, checked, shortcut, ...props }: ReaderActionProps) {
  useSyncExternalStore(observeShortcuts, shortcutSnapshot);
  if (shortcut) tooltip = shortcutDescription(shortcut, tooltip);
  const action = { ...props, as: "button", "aria-label": label, size: "small", appearance: "subtle", type: "button" } as const;
  return <Tooltip content={tooltip} relationship="description">
    {checked === undefined ? <Button {...action} /> : <ToggleButton {...action} checked={checked} />}
  </Tooltip>;
}
