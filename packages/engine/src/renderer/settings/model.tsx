import { Button, Field, Input, Select, Tooltip } from "@fluentui/react-components";
import { Delete20Regular, Save20Regular } from "@fluentui/react-icons";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { modelCatalog, providerForModel, type ModelId, type ModelProviderId, type ModelStatus } from "../../shared/model-catalog";
import { FormActions, FormStatus, TaskForm, type FormFeedback } from "../components/fluent/form";
import { ipcErrorMessage } from "../ipc-error";
import { pendingAccess, profile } from "../../platform/cloud";

const providers = Object.entries(modelCatalog) as Array<[ModelProviderId, typeof modelCatalog[ModelProviderId]]>;

type ModelSettingsHost = Pick<Window["drawbridge"], "getModel" | "setModel" | "clearModelKey">;
export function ModelSettings({ host, visible }: { host: ModelSettingsHost; visible: boolean }) {
  const [saved, setSaved] = useState<ModelStatus>();
  const [providerId, setProvider] = useState<ModelProviderId>("mock");
  const [modelId, setModel] = useState<ModelId>("mock");
  const [key, setKey] = useState("");
  const [pending, setPending] = useState<"load" | "save" | "clear">();
  const [feedback, showFeedback] = useState<FormFeedback>();
  const [keyError, showKeyError] = useState<string>();
  const keyInput = useRef<HTMLInputElement>(null);
  const focusKeyAfterClear = useRef(false);
  const provider = modelCatalog[providerId];
  const hasKey = saved?.configuredProviders.includes(providerId) ?? false;
  const disabled = !saved || !!pending;

  function display(settings: ModelStatus) {
    setSaved(settings);
    setProvider(providerForModel(settings.model));
    setModel(settings.model);
    setKey("");
    showKeyError(undefined);
  }

  async function load() {
    setPending("load");
    showFeedback(undefined);
    try { display(await host.getModel()); }
    catch { showFeedback({ text: "Could not read model settings.", intent: "error" }); }
    finally { setPending(undefined); }
  }

  const loadWhenVisible = useEffectEvent(() => {
    if (!saved && !pending) void load();
  });
  useEffect(() => {
    if (visible) loadWhenVisible();
  }, [visible]);

  useEffect(() => {
    const changed = () => void load();
    window.addEventListener("drawbridge:model-changed", changed);
    return () => window.removeEventListener("drawbridge:model-changed", changed);
  }, []);

  useEffect(() => {
    if (!pending && focusKeyAfterClear.current) {
      focusKeyAfterClear.current = false;
      const input = keyInput.current;
      if (input && input.ownerDocument.activeElement === input.ownerDocument.body) input.focus();
    }
  }, [pending]);

  function selectProvider(id: string) {
    const next = providers.find(([value]) => id === value);
    if (!next) return;
    const [nextId, nextProvider] = next;
    const savedModel = nextProvider.models.find(model => model.id === saved?.model);
    setProvider(nextId);
    setModel(savedModel?.id ?? nextProvider.models[0].id);
    setKey("");
    showKeyError(undefined);
    showFeedback(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    if (provider.requiresKey && !key.trim() && (!hasKey || key.length > 0)) {
      showKeyError(`Enter your ${provider.label} API key.`);
      keyInput.current?.focus();
      return;
    }
    setPending("save");
    showFeedback(undefined);
    try {
      if (providerId === "drawbridge") {
        const current = await profile();
        if (!current.ai.available) throw new Error(pendingAccess(current) ?? "Drawbridge AI is unavailable on this server.");
      }
      const settings = await host.setModel(modelId, provider.requiresKey ? key : "");
      display(settings);
      const active = modelCatalog[providerForModel(settings.model)].models.find(model => model.id === settings.model)!;
      showFeedback({ text: active.label + " is active.", intent: "success" });
    } catch (error) { showFeedback({ text: ipcErrorMessage(error), intent: "error" }); }
    finally { setPending(undefined); }
  }

  async function clear() {
    if (disabled || !hasKey) return;
    const input = keyInput.current;
    focusKeyAfterClear.current = input?.ownerDocument.activeElement?.id === "clear-model-key";
    setPending("clear");
    showFeedback(undefined);
    try {
      setSaved(await host.clearModelKey(providerId));
      setKey("");
      showKeyError(undefined);
      showFeedback({ text: "API key cleared.", intent: "success" });
    } catch (error) {
      focusKeyAfterClear.current = false;
      showFeedback({ text: ipcErrorMessage(error), intent: "error" });
    } finally { setPending(undefined); }
  }

  return <TaskForm id="model-settings" className="settings-model-form" aria-label="Chat model settings"
    onSubmit={save} noValidate>
    <Field label={{ children: "Provider", htmlFor: "model-provider" }}>
      <Select id="model-provider" value={providerId} disabled={disabled} onChange={(_, data) => selectProvider(data.value)}>
        {providers.map(([id, entry]) => <option key={id} value={id}>{entry.label}</option>)}
      </Select>
    </Field>
    <Field label={{ children: "Model", htmlFor: "chat-model" }}>
      <Select id="chat-model" value={modelId} disabled={disabled} onChange={(_, { value }) => {
        const next = provider.models.find(model => model.id === value);
        if (next) setModel(next.id);
        showFeedback(undefined);
      }}>
        {provider.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
      </Select>
    </Field>
    {provider.requiresKey ? (
      <Field label={{ children: provider.label + " API key", htmlFor: "model-key" }} required={!hasKey} validationMessage={keyError}
        hint={providerId === "deepseek"
          ? "DeepSeek receives your question, branch history, and permitted evidence. Flash also accepts selected page images. Markdown edit requests include the Conversation’s Parent document."
          : `${provider.label} receives your question, branch history, and permitted text evidence. Your API key is stored on this device.`}>
        <div className="model-key-controls">
          <Input id="model-key" ref={keyInput} type="password" autoComplete="off" spellCheck={false}
            value={key} disabled={disabled} placeholder={hasKey ? "Saved on this device" : ""}
            onChange={(_, data) => { setKey(data.value); showKeyError(undefined); }} />
          {hasKey ? <Tooltip content="Clear API key" relationship="label">
            <Button type="button" id="clear-model-key" appearance="subtle" disabledFocusable={!!pending}
              icon={<Delete20Regular />} onClick={clear} />
          </Tooltip> : undefined}
        </div>
      </Field>
    ) : undefined}
    {providerId === "drawbridge" && <>
      <p>Drawbridge sends your question, branch history and permitted text evidence to the Provider shown in Drawbridge Cloud.</p>
      <Button type="button" onClick={() => window.dispatchEvent(new Event("drawbridge:cloud"))}>Open Drawbridge Cloud</Button>
    </>}
    <FormActions>
      <Button type="submit" appearance="primary" disabled={!saved} disabledFocusable={!!pending} icon={<Save20Regular />}>
        Save model
      </Button>
      {!saved && feedback?.intent === "error" && !pending
        ? <Button type="button" onClick={load}>Retry</Button> : undefined}
    </FormActions>
    <FormStatus feedback={feedback} pending={pending && {
      load: "Loading model settings…", save: "Saving model settings…", clear: "Clearing API key…",
    }[pending]} />
  </TaskForm>;
}
