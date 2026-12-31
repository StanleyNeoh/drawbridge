import { parseUuid } from "../shared/forest-contracts";

const kinds = ["chats", "notes", "anchors", "markdown", "pdf", "images"] as const;
type CascadeKind = typeof kinds[number];

/** The string form is persisted in selection journals; keep it compatible with older journals. */
export function cascadeIdentity(entry: { kind: unknown; id: unknown }): string {
  if (!kinds.some(kind => kind === entry.kind)) throw new Error("Invalid cascade member kind");
  return `${entry.kind as CascadeKind}:${parseUuid(entry.id)}`;
}

export function validCascadeGroup(group: unknown): group is string[] {
  return Array.isArray(group) && group.every(key => {
    if (typeof key !== "string") return false;
    const separator = key.indexOf(":");
    try {
      return cascadeIdentity({ kind: key.slice(0, separator), id: key.slice(separator + 1) }) === key;
    } catch {
      return false;
    }
  });
}
