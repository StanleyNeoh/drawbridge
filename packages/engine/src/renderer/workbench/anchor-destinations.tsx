import { Button } from "@fluentui/react-components";
import { visiblePassageText, type ForestNodeRef, type PassageAnchorV1 } from "../../shared/forest-contracts";
import { FormActions } from "../components/fluent/form";
import { makeDialog, showFluentDialog } from "./annotations";
import { forestNodeLabel } from "./forest-node-label";

export function anchorSelectionLabel(anchor: PassageAnchorV1) {
  if (anchor.kind === "markdown-text") return "\u2693 at position " + (anchor.text.from + 1);
  if ("text" in anchor) return visiblePassageText(anchor.text);
  if (anchor.kind === "pdf-region") return "Selected region on page " + (anchor.pageIndex + 1);
  if (anchor.kind === "image-region") return "Selected image region";
  return "Whole answer";
}

export interface AnchorDestination {
  title: string;
  kind?: ForestNodeRef["kind"];
  open?: () => void;
}

export function chooseAnchorDestination(root: HTMLElement, destinations: readonly AnchorDestination[]) {
  if (destinations.length === 1 && destinations[0].open) {
    destinations[0].open();
    return;
  }
  const dialog = makeDialog(root, "Anchor destinations");
  const firstAvailable = destinations.findIndex(destination => destination.open);
  showFluentDialog(dialog, <>
    <ul className="wb-anchor-destinations">
      {destinations.map(({ title, kind, open }, index) => <li key={index}>
        {open ? <Button type="button" autoFocus={index === firstAvailable} onClick={() => {
          dialog.close();
          open();
        }}>{title}{kind && " · " + forestNodeLabel(kind)}</Button> : <span>{title} · Unavailable</span>}
      </li>)}
    </ul>
    <FormActions>
      <Button type="button" autoFocus={firstAvailable === -1} onClick={() => dialog.close()}>Close</Button>
    </FormActions>
  </>);
}
