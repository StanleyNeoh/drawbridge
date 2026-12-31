// One catalog owns settings, dispatch, and shortcut descriptions. Contexts refer
// to focused panels; Markdown editor actions also compete with Markdown actions.
const platform = typeof navigator !== "undefined" ? navigator.platform : "";
const mac = /Mac/.test(platform);
const primary = mac ? "Meta" : "Ctrl";
export function primaryModifier(event: Pick<MouseEvent, "ctrlKey" | "metaKey">) {
  return mac ? event.metaKey : event.ctrlKey;
}
export function shortcutModifierHelp() {
  return (mac ? "Use Ctrl, Option or Cmd with a key, for example Cmd+Option+R." : "Use Ctrl or Alt with a key, for example Ctrl+Alt+R.") +
    " Letters, digits and punctuation name physical key positions on a US keyboard, regardless of the printed layout or Shift symbol.";
}
export function shortcutDisplayBinding(binding: string) {
  return mac ? binding.replace("Meta", "Cmd").replace("Alt", "Option") : binding;
}
export const shortcutActions = {
  selectRegion: { label: "Select region", context: "PDF or Image", scopes: ["pdf", "image"], default: `${primary}+Shift+R` },
  markdownPreview: { label: "Markdown preview", context: "Markdown Document", scopes: ["markdown"], default: `${primary}+Shift+P` },
  markdownTask: { label: "Edit with Conversation", context: "Markdown editor", scopes: ["markdown"], default: `${primary}+Shift+Enter` },
  markdownSuggest: { label: "Suggest continuation", context: "Markdown editor", scopes: ["markdown"], default: "Alt+/" },
  markdownSplit: { label: "Split editor", context: "Markdown Document", scopes: ["markdown"], default: `${primary}+Alt+S` },
} as const;
export type ShortcutAction = keyof typeof shortcutActions;
const actions = Object.keys(shortcutActions) as ShortcutAction[];
const storageKey = "drawbridge.shortcuts.v1";
let snapshot: string | undefined;
const listeners = new Set<() => void>();
let watching = false;
type Bindings = Partial<Record<ShortcutAction, string>>;
function read() { try { return localStorage.getItem(storageKey) ?? "{}"; } catch { return "{}"; } }
export function shortcutSnapshot() { return snapshot ??= read(); }
function savedBindings(): Bindings {
  try {
    const value = JSON.parse(shortcutSnapshot());
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
export function observeShortcuts(listener: () => void) {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    window.addEventListener("storage", event => {
      if (event.key !== storageKey && event.key !== null) return;
      snapshot = read();
      for (const changed of listeners) changed();
    });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function normalize(text: string) {
  const parts = text.trim().split("+").map(value => value.trim());
  const key = parts.pop();
  if (!key || !/^(?:[a-z0-9/.,;\[\]\\'`=-]|Enter|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-2]))$/i.test(key)) return;
  const aliases: Record<string, string> = { ctrl: "Ctrl", control: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift", meta: "Meta", cmd: "Meta", command: "Meta" };
  const modifiers = parts.map(part => aliases[part.toLowerCase()]);
  if (modifiers.some(value => !value) || new Set(modifiers).size !== modifiers.length ||
      !modifiers.some(value => value === "Ctrl" || value === "Meta" || value === "Alt")) return;
  const named = key.toLowerCase() === "enter" ? "Enter" : key.length === 1 || /^f\d+$/i.test(key) ? key.toUpperCase() : key;
  const canonical = named.replace(/^Arrow(up|down|left|right)$/i, (_, direction) => "Arrow" + direction[0].toUpperCase() + direction.slice(1).toLowerCase());
  return [...["Ctrl", "Meta", "Alt", "Shift"].filter(value => modifiers.includes(value)), canonical].join("+");
}
function reserved(binding: string) {
  // Windows and Linux reserve their system modifier. Apply this to restored
  // preferences too, so a binding moved between platforms cannot intercept it.
  if (!mac && binding.split("+").includes("Meta")) return true;
  if (mac && /^Meta\+(?:Shift\+[345]|H|Alt\+M|`)$/.test(binding)) return true;
  // Keep editing, clipboard import, links, menus, native window and pane keys.
  if (/^(Ctrl|Meta)\+(?:Shift\+)?(?:Arrow(?:Up|Down|Left|Right)|[IM/\[\]\\])$/.test(binding) ||
    /^(Ctrl|Meta)\+Shift\+(?:[KVICJ]|\\)$/.test(binding) ||
    /^(?:Ctrl|Meta)\+(?:Enter|Alt\+\\)$/.test(binding) ||
    /^Alt\+(?:Shift\+)?(?:Arrow(?:Up|Down|Left|Right)|[LA])$/.test(binding)) return true;
  return /^(Ctrl|Meta)\+(?:[ACVXZYSFNWQ]|Shift\+Z)$/.test(binding) ||
    /^(?:Alt\+(?:Enter|F4)|Ctrl\+Alt\+Arrow(?:Right|Down)|Alt\+Shift\+Arrow(?:Up|Down|Left|Right))$/.test(binding) ||
    /^(?:Ctrl|Meta)\+(?:Alt\+)?(?:F[1-9]|F1[0-2])$/.test(binding);
}
function competing(left: ShortcutAction, right: ShortcutAction) {
  return shortcutActions[left].scopes.some(scope => (shortcutActions[right].scopes as readonly string[]).includes(scope));
}
function resolvedBindings(): Record<ShortcutAction, string> {
  const saved = savedBindings();
  const defaults = Object.fromEntries(actions.map(action => [action, shortcutActions[action].default])) as Record<ShortcutAction, string>;
  const bindings = { ...defaults };
  for (const action of actions) {
    const candidate = typeof saved[action] === "string" ? normalize(saved[action]) : undefined;
    if (candidate && !reserved(candidate)) bindings[action] = candidate;
  }
  // Discard a corrupt conflicting set together so a fallback cannot collide
  // with another saved binding. Valid remaps are evaluated as a complete set.
  if (actions.some(action => actions.some(other => other !== action && competing(action, other) && bindings[action] === bindings[other]))) return defaults;
  return bindings;
}
export function shortcutBinding(action: ShortcutAction) { return resolvedBindings()[action]; }
export function shortcutDescription(action: ShortcutAction, label: string = shortcutActions[action].label) {
  return `${label} (${shortcutDisplayBinding(shortcutBinding(action))})`;
}
export function saveShortcut(action: ShortcutAction, text: string): string | undefined {
  const binding = normalize(text);
  if (!binding) return shortcutModifierHelp();
  if (!mac && binding.split("+").includes("Meta")) {
    return `That shortcut is reserved by the operating system. Choose Ctrl or Alt instead of the ${/Win/.test(platform) ? "Windows" : "Super"} key.`;
  }
  if (reserved(binding)) return "That shortcut is reserved for editing, navigation or window controls. Choose another binding.";
  const conflict = actions.find(other => other !== action && competing(action, other) && shortcutBinding(other) === binding);
  if (conflict) return `Already used by ${shortcutActions[conflict].label} in ${shortcutActions[conflict].context}. Choose another binding.`;
  const next = JSON.stringify({ ...resolvedBindings(), [action]: binding });
  try { localStorage.setItem(storageKey, next); } catch { return "Could not save the shortcut. Try again."; }
  snapshot = next;
  for (const changed of listeners) changed();
}
export function shortcutMatches(event: KeyboardEvent, action: ShortcutAction) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.getModifierState("AltGraph")) return false;
  // Printable bindings name physical key positions, consistently with Settings.
  // event.key is layout/modifier dependent (UK Shift+2 is a quote).
  const punctuation: Record<string, string> = {
    Slash: "/", Period: ".", Comma: ",", Semicolon: ";", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Quote: "'", Backquote: "`", Equal: "=", Minus: "-",
  };
  const position = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code);
  const base = position ? position[1] ?? position[2]! : punctuation[event.code] ?? event.key;
  const key = base.length === 1 ? base.toUpperCase() : base;
  return [event.ctrlKey && "Ctrl", event.metaKey && "Meta", event.altKey && "Alt", event.shiftKey && "Shift", key]
    .filter(Boolean).join("+") === shortcutBinding(action);
}
export function bindShortcuts(panel: HTMLElement, handlers: Partial<Record<ShortcutAction, () => boolean | void>>) {
  function keydown(event: KeyboardEvent) {
    const target = event.target as Element | null;
    if (target?.closest("input,textarea,select,dialog,[popover]")) return;
    for (const action of actions) {
      const handler = handlers[action];
      if (!handler || !shortcutMatches(event, action)) continue;
      if (handler() === false) return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
  }
  panel.addEventListener("keydown", keydown, true);
  return () => panel.removeEventListener("keydown", keydown, true);
}
