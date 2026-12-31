import type { PassageAnchorV1 } from "../../shared/forest-contracts";
import type { AnchorJumpOptions } from "./anchor-navigation";

export interface ForestNavigation {
  open(id: string): void;
  jump(anchor: PassageAnchorV1, options?: AnchorJumpOptions): Promise<boolean>;
  isAvailable(id: string): boolean;
  activate(origin: HTMLElement, action: () => void): void;
}
