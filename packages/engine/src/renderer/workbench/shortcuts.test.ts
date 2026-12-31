import { afterAll, expect, test } from "bun:test";

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterAll(() => {
  for (const [key, descriptor] of [["navigator", originalNavigator], ["localStorage", originalStorage]] as const) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
async function shortcuts(platform: string, saved = "{}") {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { platform } });
  let value = saved;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => value, setItem: (_key: string, next: string) => { value = next; },
  } });
  return import(`./shortcuts.ts?scenario=${platform}-${saved}`);
}
function keyboard(key: string, code: string, modifiers: Partial<KeyboardEvent> = {}) {
  return { key, code, ctrlKey: true, shiftKey: true, getModifierState: () => false, ...modifiers } as KeyboardEvent;
}

test("accepted shifted digits and punctuation activate Select region", async () => {
  const api = await shortcuts("Win32");
  for (const [binding, key, code, modifiers] of [
    ["Ctrl+Shift+1", "!", "Digit1", {}],
    ["Ctrl+Shift+2", '"', "Digit2", {}], // UK
    ["Ctrl+Shift+3", "§", "Digit3", {}], // German
    ["Ctrl+Shift+;", "Ö", "Semicolon", {}], // German key position
    ["Ctrl+Shift+R", "R", "KeyR", {}],
    ["Ctrl+Alt+R", "r", "KeyR", { shiftKey: false, altKey: true }],
    ["Ctrl+Alt+Shift+/", "?", "Slash", { altKey: true }],
    ["Ctrl+Shift+;", ":", "Semicolon", {}],
    ["Ctrl+Shift+=", "+", "Equal", {}],
  ] as const) {
    expect(api.saveShortcut("selectRegion", binding)).toBeUndefined();
    expect(api.shortcutMatches(keyboard(key, code, modifiers), "selectRegion")).toBe(true);
    expect(api.shortcutMatches(keyboard(key, code, { ...modifiers, shiftKey: !binding.includes("Shift+") }), "selectRegion")).toBe(false);
  }
});

test("Windows and Linux reject system Meta bindings and restored preferences fall back", async () => {
  for (const platform of ["Win32", "Linux x86_64"]) {
    const api = await shortcuts(platform, JSON.stringify({ selectRegion: "Meta+D" }));
    expect(api.primaryModifier({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(api.primaryModifier({ ctrlKey: false, metaKey: true })).toBe(false);
    expect(api.shortcutBinding("selectRegion")).toBe("Ctrl+Shift+R");
    expect(api.shortcutMatches(keyboard("d", "KeyD", { ctrlKey: false, shiftKey: false, metaKey: true }), "selectRegion")).toBe(false);
    expect(api.saveShortcut("selectRegion", "Meta+L")).toContain("reserved");
    expect(api.saveShortcut("selectRegion", "Cmd+D")).toContain("reserved");
    expect(api.shortcutModifierHelp()).toContain("Use Ctrl or Alt with a key, for example Ctrl+Alt+R.");
    expect(api.shortcutModifierHelp()).toContain("physical key positions");
  }
});

test("macOS keeps Cmd bindings and describes macOS modifiers", async () => {
  const api = await shortcuts("MacIntel");
  expect(api.primaryModifier({ ctrlKey: false, metaKey: true })).toBe(true);
  expect(api.primaryModifier({ ctrlKey: true, metaKey: false })).toBe(false);
  expect(api.saveShortcut("selectRegion", "Cmd+D")).toBeUndefined();
  expect(api.shortcutDescription("selectRegion")).toBe("Select region (Cmd+D)");
  expect(api.shortcutModifierHelp()).toContain("Use Ctrl, Option or Cmd with a key, for example Cmd+Option+R.");
  expect(api.saveShortcut("selectRegion", "Cmd+Shift+3")).toContain("reserved");
});

test("AltGraph text entry bypasses shortcuts while deliberate Ctrl+Alt still matches", async () => {
  for (const platform of ["Win32", "Linux x86_64"]) {
    const api = await shortcuts(platform);
    const modifiers = { shiftKey: false, altKey: true };
    expect(api.shortcutMatches(keyboard("ś", "KeyS", {
      ...modifiers, getModifierState: modifier => modifier === "AltGraph",
    }), "markdownSplit")).toBe(false);
    expect(api.shortcutMatches(keyboard("s", "KeyS", modifiers), "markdownSplit")).toBe(true);
    for (const safeguard of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }]) {
      expect(api.shortcutMatches(keyboard("s", "KeyS", { ...modifiers, ...safeguard }), "markdownSplit")).toBe(false);
    }
  }
});
