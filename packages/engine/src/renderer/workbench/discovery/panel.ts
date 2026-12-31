import type { PassageAnchorV1 } from "../../../shared/forest-contracts";
import { iconButton } from "../elements";
import type { ForestNavigation } from "../forest-navigation";
import { workbenchPanel } from "../workbench-panel";
import { mountMindMap, type MindMapOptions } from "./mind-map";
import { mountSearch, type SearchOptions } from "./search";
import "./panel.css";

type DiscoveryOptions = SearchOptions & MindMapOptions & {
  navigation: Pick<ForestNavigation, "open" | "jump" | "activate">;
};

export type Visit = (id: string, anchor?: PassageAnchorV1, pulse?: boolean) => void;

export function mountDiscovery(options: DiscoveryOptions) {
  function utility(title: string, icon: string, mount: typeof mountSearch | typeof mountMindMap) {
    let panel: ReturnType<typeof workbenchPanel> | undefined;
    let view: ReturnType<typeof mount>;
    const trigger = iconButton(title, icon, () => show());
    function show(docked = false) {
      if (panel) { panel.show(); return panel.id; }
      const opened = workbenchPanel(trigger, { title, docked, className: "db-discovery", onShow: () => view.onShow(),
        onClose() { view.dispose(); panel = undefined; },
      });
      view = mount(opened.content, options, (id, anchor, pulse) => {
        options.navigation.activate(opened.content, () => {
          if (anchor) void options.navigation.jump(anchor, { pulse });
          else options.navigation.open(id);
        });
      });
      panel = opened;
      panel.show();
      return panel.id;
    }
    trigger.disabled = true;
    options.toolbar.append(trigger);
    return { show, enable() { trigger.disabled = false; }, refresh() { if (panel) view.refresh(); } };
  }

  const search = utility("Search", "search", mountSearch);
  const map = utility("Mind map", "graph", mountMindMap);
  return {
    enable() { search.enable(); map.enable(); },
    showDockedMap() { return map.show(true); },
    refresh() { search.refresh(); map.refresh(); },
  };
}
