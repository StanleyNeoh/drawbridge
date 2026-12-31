import {
  createDOMRenderer, FluentProvider, RendererProvider, webDarkTheme, webLightTheme,
  type FluentProviderProps,
} from "@fluentui/react-components";
import { useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { watchPanelDocument } from "../../workbench/panel-document";

export type Appearance = "light" | "dark";
const themeKey = "drawbridge.appearance.theme";
const fontFamilyBase = 'Geist, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
const themes = {
  light: {
    ...webLightTheme, fontFamilyBase,
    colorNeutralForeground1: "#26293a", colorNeutralForeground2: "#545972",
    colorNeutralBackground3: "#f3f4fc", colorNeutralStroke2: "#dfe1ed",
    colorBrandForegroundLink: "#4c4fb3", colorBrandForeground1: "#4c4fb3",
    colorCompoundBrandForeground1: "#4c4fb3", colorCompoundBrandStroke: "#5558bb",
    colorBrandBackground: "#5558bb", colorBrandBackgroundHover: "#4749a6",
    colorSubtleBackgroundHover: "#e9ebfa", colorSubtleBackgroundSelected: "#dfe2fa",
  },
  dark: {
    ...webDarkTheme, fontFamilyBase,
    colorNeutralForeground1: "#ecedf6", colorNeutralForeground2: "#b7bbd0", colorNeutralForeground3: "#acb0c9",
    colorNeutralBackground1: "#1b1d29", colorNeutralBackground1Hover: "#2b2e40",
    colorNeutralBackground2: "#181a26", colorNeutralBackground3: "#141620", colorNeutralBackground4: "#11131d",
    colorNeutralStroke1: "#696e8b", colorNeutralStroke2: "#323446", colorNeutralStrokeAccessible: "#868ba7",
    colorBrandForegroundLink: "#b5beff", colorBrandForegroundLinkHover: "#ced4ff",
    colorBrandForeground1: "#b5beff", colorBrandForeground2: "#d5dbff", colorBrandBackground2: "#343753",
    colorCompoundBrandForeground1: "#b5beff", colorCompoundBrandStroke: "#aab4ff",
    colorBrandBackground: "#565abc", colorBrandBackgroundHover: "#6064c8", colorBrandBackgroundPressed: "#4348a0",
    colorSubtleBackgroundHover: "#292c3d", colorSubtleBackgroundSelected: "#343753", colorSubtleBackgroundPressed: "#3a3e59",
  },
};
const chromeTokens = {
  "--ink": "colorNeutralForeground1",
  "--muted": "colorNeutralForeground2",
  "--accent": "colorBrandForegroundLink",
  "--line": "colorNeutralStroke2",
  "--surface": "colorNeutralBackground1",
  "--canvas": "colorNeutralBackground3",
  "--focus": "colorStrokeFocus2",
  "--primary-background": "colorBrandBackground",
  "--primary-hover": "colorBrandBackgroundHover",
  "--primary-foreground": "colorNeutralForegroundOnBrand",
  "--control-hover": "colorSubtleBackgroundHover",
  "--control-pressed": "colorSubtleBackgroundPressed",
  "--control-selected": "colorSubtleBackgroundSelected",
  "--control-border": "colorNeutralStroke1",
  "--control-disabled": "colorNeutralForegroundDisabled",
  "--surface-hover": "colorNeutralBackground1Hover",
  "--status-error": "colorStatusDangerForeground1",
  "--status-warning": "colorStatusWarningForeground1",
  "--status-success": "colorStatusSuccessForeground1",
} as const;

export function getAppearance(): Appearance {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

const themeRules = (Object.entries(themes) as Array<[Appearance, typeof webLightTheme]>).map(([appearance, theme]) => {
  const declarations = Object.entries(chromeTokens).map(([property, token]) => property + ":" + theme[token]).join(";");
  return ":root[data-theme=" + appearance + "]{" + declarations + "}";
}).join("\n");

export function applyAppearance(owner: Document, appearance: Appearance) {
  if (!owner.head.querySelector("style[data-drawbridge-theme]")) {
    const style = owner.createElement("style");
    style.dataset.drawbridgeTheme = "";
    style.textContent = themeRules;
    owner.head.append(style);
  }
  owner.documentElement.dataset.theme = appearance;
}

export function initializeAppearance() {
  let appearance: Appearance = "dark";
  try {
    if (localStorage.getItem(themeKey) === "light") appearance = "light";
  } catch { /* The current session can still use either theme. */ }
  applyAppearance(document, appearance);
}

export function setAppearance(appearance: Appearance) {
  applyAppearance(document, appearance);
  try {
    localStorage.setItem(themeKey, appearance);
    return true;
  } catch { return false; }
}

export function observeAppearance(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export function useAppearance() {
  return useSyncExternalStore(observeAppearance, getAppearance);
}

const renderers = new WeakMap<Document, ReturnType<typeof createDOMRenderer>>();
function rendererFor(owner: Document) {
  let renderer = renderers.get(owner);
  if (!renderer) {
    renderer = createDOMRenderer(owner);
    renderers.set(owner, renderer);
  }
  return renderer;
}

type FluentSurfaceProps = Pick<FluentProviderProps, "className" | "children" | "targetDocument">;
export function FluentSurface({ targetDocument = document, ...props }: FluentSurfaceProps) {
  const appearance = useAppearance();
  return <RendererProvider renderer={rendererFor(targetDocument)} targetDocument={targetDocument}>
    <FluentProvider {...props} targetDocument={targetDocument} theme={themes[appearance]} />
  </RendererProvider>;
}

export function mountFluentSurface(panel: HTMLElement, className?: string) {
  const root = createRoot(panel);
  let children: ReactNode;
  const render = () => root.render(
    <FluentSurface className={className} targetDocument={panel.ownerDocument}>{children}</FluentSurface>,
  );
  const owner = watchPanelDocument(panel, () => {
    render();
    return () => {};
  });
  return {
    render(next: ReactNode) { children = next; render(); },
    refresh: owner.refresh,
    dispose() { owner.dispose(); root.unmount(); },
  };
}
