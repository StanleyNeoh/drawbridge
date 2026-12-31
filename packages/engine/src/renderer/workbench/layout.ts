import type { SerializedDockview, SerializedDockviewGroup } from "dockview";
import { toolPanelComponent } from "./workbench-panel";

type GridNode = SerializedDockview["grid"]["root"];
type GroupState = SerializedDockviewGroup["group"];
type Popout = NonNullable<SerializedDockview["popoutGroups"]>[number];

export function persistentLayout(layout: SerializedDockview, keep = (_id: string) => true): SerializedDockview {
  const panels = Object.fromEntries(Object.entries(layout.panels).filter(([id, panel]) =>
    panel.contentComponent !== toolPanelComponent && keep(id)));
  if (Object.keys(panels).length === Object.keys(layout.panels).length) return layout;

  const groups = new Set<string>();
  function pruneGroup(group: GroupState) {
    const views = group.views.filter(id => Object.hasOwn(panels, id));
    if (!views.length) return;
    const tabGroups = group.tabGroups?.map(tabGroup => ({
      ...tabGroup, panelIds: tabGroup.panelIds.filter(id => views.includes(id)),
    })).filter(tabGroup => tabGroup.panelIds.length);
    groups.add(group.id);
    return { ...group, views, tabGroups, activeView: group.activeView && views.includes(group.activeView) ? group.activeView : views[0] };
  }
  function pruneChildren(root: GridNode, references: Set<string>): GridNode {
    const children = (root.data as GridNode[]).flatMap(child => {
      if (child.type === "branch") {
        const branch = pruneChildren(child, references);
        return (branch.data as GridNode[]).length ? [branch] : [];
      }
      const group = child.data as GroupState;
      const retained = pruneGroup(group);
      if (retained) return [{ ...child, data: retained }];
      if (references.has(group.id)) return [{ ...child, data: { ...group, views: [], activeView: undefined, tabGroups: undefined } }];
      return [];
    });
    return { ...root, data: children };
  }
  // Dockview leaves a grid slot for each detached group to return to.
  const references = new Set<string>();
  const popoutGroups = layout.popoutGroups?.flatMap<Popout>(popout => {
    const { gridReferenceGroup } = popout;
    if (popout.grid) {
      const root = pruneChildren(popout.grid.root, new Set());
      if (!(root.data as GridNode[]).length) return [];
      if (gridReferenceGroup) references.add(gridReferenceGroup);
      return [{ ...popout, grid: { ...popout.grid, root } }];
    }
    const data = popout.data && pruneGroup(popout.data);
    if (!data) return [];
    if (gridReferenceGroup) references.add(gridReferenceGroup);
    return [{ ...popout, data }];
  });
  const root = pruneChildren(layout.grid.root, references);
  return { ...layout, panels, grid: { ...layout.grid, root }, popoutGroups,
    activeGroup: layout.activeGroup && groups.has(layout.activeGroup) ? layout.activeGroup : undefined };
}
