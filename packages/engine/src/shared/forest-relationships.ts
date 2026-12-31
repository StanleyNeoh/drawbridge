import type { ChatSummary } from "./chat-summary";
import { chatTitle } from "./chat-summary";
import { referenceAt, type ChatRecordV1, type ForestNodeRef, type ForestReference, type NoteRecordV1,
  type PassageAnchorV1, type ResourceRecord } from "./forest-contracts";
import type { ImageRecord } from "./image-records";

export const forestNodeKey = (node: ForestNodeRef) => `${node.kind}:${node.id}`;

export interface RelatedForestNode {
  node: ForestNodeRef;
  parent?: ForestNodeRef;
  anchor?: PassageAnchorV1;
}

export interface NamedForestNode extends RelatedForestNode {
  path?: string;
  title?: string;
}

interface ForestNodeRecords {
  chats: readonly (ChatRecordV1 | ChatSummary)[];
  resources: readonly ResourceRecord[];
  notes?: readonly NoteRecordV1[];
  images?: readonly ImageRecord[];
}

function referenceOf(record: Partial<ForestReference>) {
  if (record.parent) return { parent: record.parent, anchor: record.anchor };
  if (record.anchor) return referenceAt(record.anchor);
}

// Callers choose which records are eligible. Discovery can include unavailable Nodes,
// while Reference changes require an available destination and deletion also needs tombstone policy.
export function forestRelationshipNodes({ chats, resources, notes = [], images = [] }: ForestNodeRecords): NamedForestNode[] {
  const nodes: NamedForestNode[] = chats.map(chat => ({ node: { kind: "chat", id: chat.id }, title: chatTitle(chat), ...chat.reference }));
  const files = new Map(resources.map(file => [file.resourceId, file]));
  for (const note of notes) {
    const file = files.get(note.id);
    nodes.push({ node: { kind: "markdown", id: note.id }, title: note.title ?? file?.title,
      path: file?.relativePath ?? note.relativePath, ...(file && referenceOf(file) || referenceOf(note)) });
    files.delete(note.id);
  }
  for (const file of files.values()) nodes.push({ node: { kind: file.kind, id: file.resourceId },
    path: file.relativePath, title: file.title, ...referenceOf(file) });
  for (const image of images) nodes.push({ node: { kind: "image", id: image.id },
    path: image.relativePath, title: image.title, ...referenceOf(image) });
  return nodes;
}

export class ForestRelationships<T extends RelatedForestNode> {
  private readonly nodes = new Map<string, T>();
  private readonly families = new Map<string, { parent: ForestNodeRef; children: T[] }>();

  constructor(nodes: Iterable<T>) {
    for (const entry of nodes) {
      this.nodes.set(forestNodeKey(entry.node), entry);
      if (!entry.parent) continue;
      const key = forestNodeKey(entry.parent);
      const family = this.families.get(key);
      if (family) family.children.push(entry);
      else this.families.set(key, { parent: entry.parent, children: [entry] });
    }
  }

  get(node: ForestNodeRef) { return this.nodes.get(forestNodeKey(node)); }
  parentOf(node: ForestNodeRef) { return this.get(node)?.parent; }
  childrenOf(node: ForestNodeRef): readonly T[] { return this.families.get(forestNodeKey(node))?.children ?? []; }
  parentsWithChildren() { return this.families.values(); }

  pathToRoot(start: ForestNodeRef) {
    const path: T[] = [];
    const seen = new Set<string>();
    let next: ForestNodeRef | undefined = start;
    while (next) {
      const key = forestNodeKey(next);
      if (seen.has(key)) return { status: "cycle" as const, path, node: next };
      const current = this.get(next);
      if (!current) return { status: "missing" as const, path, node: next };
      seen.add(key);
      path.push(current);
      next = current.parent;
    }
    return { status: "root" as const, path };
  }
}
