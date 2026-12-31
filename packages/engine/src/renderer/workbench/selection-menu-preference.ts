export type SelectionMenuPreference = "immediate" | "delayed" | "off";
const key = "drawbridge.selection-menu";
let preference: SelectionMenuPreference;
const listeners = new Set<() => void>();

export function getSelectionMenuPreference(): SelectionMenuPreference {
  if (preference) return preference;
  try {
    const saved = localStorage.getItem(key);
    if (saved === "immediate" || saved === "off") return preference = saved;
  } catch { /* Keep selection actions available when storage is unavailable. */ }
  return preference = "delayed";
}

export function setSelectionMenuPreference(next: SelectionMenuPreference) {
  preference = next;
  for (const listener of listeners) listener();
  try { localStorage.setItem(key, next); return true; }
  catch { return false; }
}

export function observeSelectionMenuPreference(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
