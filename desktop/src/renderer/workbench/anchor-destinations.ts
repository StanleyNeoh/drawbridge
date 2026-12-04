import { makeDialog } from "./annotations";
import { button, element } from "./elements";
import type { ForestNodeRef } from "../../shared/forest-contracts";

export interface AnchorDestination {
  title: string;
  kind?: ForestNodeRef["kind"];
  open?: () => void;
}

const nodeLabel = { chat: "Conversation", markdown: "Markdown Document", pdf: "PDF Document", image: "Image" };

export function containsPoint(rect: DOMRectReadOnly, x: number, y: number) {
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
}

export function chooseAnchorDestination(root: HTMLElement, destinations: readonly AnchorDestination[]) {
  if (destinations.length === 1 && destinations[0].open) {
    destinations[0].open();
    return;
  }
  const dialog = makeDialog(root, "Anchor destinations");
  const list = element("ul");
  for (const destination of destinations) {
    const item = element("li");
    const open = destination.open;
    if (open) {
      item.append(button(destination.title + (destination.kind ? " · " + nodeLabel[destination.kind] : ""), () => {
        dialog.close();
        open();
      }));
    } else item.append(element("span", "", destination.title + " · Unavailable"));
    list.append(item);
  }
  dialog.append(list, button("Close", () => dialog.close()));
  dialog.showModal();
}
