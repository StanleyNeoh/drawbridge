import type { PassageAnchorV1 } from "./forest-contracts";

export const searchPageSize = 100;
export type MatchKind = "File name" | "Markdown" | "Library title" | "Chat title" | "Opening question" | "Question" | "Answer" | "Excerpt";
export type SearchMatch = {
  treeId: string; resourceId?: string; unavailable: boolean; kind: MatchKind;
  label: string; target: string; anchor?: PassageAnchorV1;
};
