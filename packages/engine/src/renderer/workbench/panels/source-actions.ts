import type { SentQuestion } from "../../chat/sent-question";
import type { PassageAnchorV1, SourceAnchorV1 } from "../../../shared/forest-contracts";
import type { PassageQuestion } from "../passage-actions";

export interface SourcePanelActions {
  ask(id: string, anchor?: SourceAnchorV1): void;
  explain(owner: HTMLElement, anchor: SourceAnchorV1, question: PassageQuestion): Promise<SentQuestion | false>;
  addMarkdown(owner: HTMLElement, anchor: PassageAnchorV1, capture?: Blob): Promise<void>;
  canUseParentAnchor(id: string): boolean;
  useParentAnchor(anchor: PassageAnchorV1, capture?: Blob): Promise<void>;
  openAnchors(anchors: readonly PassageAnchorV1[], owner: HTMLElement): boolean;
  recognize?(screenshotId: string): void;
}
