import { Button, Field, Input } from "@fluentui/react-components";
import { useEffect, useState, useSyncExternalStore } from "react";
import { FormStatus, TaskForm } from "../components/fluent/form";
import { observeShortcuts, saveShortcut, shortcutActions, shortcutBinding, shortcutDisplayBinding, shortcutModifierHelp, shortcutSnapshot, type ShortcutAction } from "../workbench/shortcuts";

export function ShortcutSettings() {
  useSyncExternalStore(observeShortcuts, shortcutSnapshot);
  return <div className="settings-shortcuts">
    <p>Shortcuts apply to the focused document. Editing, clipboard, menu and window shortcuts stay available.</p>
    <p>{shortcutModifierHelp()} The same binding can be used in separate document types.</p>
    {(Object.keys(shortcutActions) as ShortcutAction[]).map(action =>
      <ShortcutSetting key={action} action={action} binding={shortcutDisplayBinding(shortcutBinding(action))} />)}
  </div>;
}
function ShortcutSetting({ action, binding }: { action: ShortcutAction; binding: string }) {
  const definition = shortcutActions[action];
  const [value, setValue] = useState(binding);
  useEffect(() => setValue(binding), [binding]);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  return <TaskForm aria-label={definition.label + " shortcut preferences"} onSubmit={event => {
    event.preventDefault(); const error = saveShortcut(action, value); setError(error); setSaved(!error);
  }}>
    <Field label={definition.label + " shortcut"} hint={definition.context} validationMessage={error} validationState={error ? "error" : "none"}>
      <Input value={value} onChange={(_, data) => { setValue(data.value); setSaved(false); setError(undefined); }} />
    </Field>
    <div className="settings-shortcut-actions">
      <Button type="submit" size="small" aria-label={`Save ${definition.label} shortcut`}>Save shortcut</Button>
      <Button type="button" size="small" onClick={() => { setValue(shortcutDisplayBinding(definition.default)); setSaved(false); setError(undefined); }}>Use default</Button>
    </div>
    <FormStatus feedback={saved ? { text: "Shortcut saved.", intent: "success" } : undefined} />
  </TaskForm>;
}
