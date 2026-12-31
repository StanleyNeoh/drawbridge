import type { ForestOperations } from "./forest-router";
import { loadLayout, saveLayout } from "../services/layout-files";

export function registerForestLayoutHandlers({ bound }: Pick<ForestOperations, "bound">) {
  bound("load-layout", async current => (await loadLayout(current.layout)) ?? null);
  bound("save-layout", (current, layout) => {
    if (!layout || typeof layout !== "object") throw new Error("Invalid workspace layout");
    return saveLayout(current.layout, layout);
  });
}
