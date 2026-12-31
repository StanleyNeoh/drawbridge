import { refreshAnchorPath, parseDocumentRevision, parseForestRelativePath, parseUuid, type ChatRecordV1, type DocumentRevision, type ForestRelativePath,
  type ResourceRef, type UUID } from "../shared/forest-contracts";
import { parseMarkdownAnchorKey } from "../shared/markdown-anchors";
import { parseFilesystemEntryIdentity, type FilesystemEntryIdentity } from "./files";

export const moveJournal = ".meta/move-entry.pending.json";

declare const directoryFingerprintBrand: unique symbol;
export type DirectoryFingerprint = `sha256:${string}` & { readonly [directoryFingerprintBrand]: true };

export function parseDirectoryFingerprint(value: unknown): DirectoryFingerprint {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value)) {
    throw new Error("Expected a SHA-256 directory fingerprint");
  }
  return value as DirectoryFingerprint;
}

export function explorerPath(value: unknown) {
  const path = parseForestRelativePath(value);
  if (path.split("/").some(part => /^\.(git|hg|svn)$/i.test(part))) throw new Error("Reserved forest path");
  return path;
}

const comparable = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
export function atOrBelow(path: string, folder: string) {
  return comparable(path) === comparable(folder) || comparable(path).startsWith(comparable(folder) + "/");
}

export class PendingMove {
  private paths: ForestRelativePath[] = [];

  get active() { return this.paths.length > 0; }

  hold(placements: readonly { from: ForestRelativePath; to: ForestRelativePath }[]) {
    this.paths = placements.flatMap(({ from, to }) => [from, to]);
  }

  clear() { this.paths = []; }

  includes(path: string, recursive = false) {
    return this.paths.some(placement => atOrBelow(path, placement) || (recursive && atOrBelow(placement, path)));
  }

  assertAvailable(path: string, recursive = false) {
    if (this.includes(path, recursive)) throw new Error("The Forest Node's move is still pending");
  }
}

export function movedPath(path: ForestRelativePath, from: ForestRelativePath, to: ForestRelativePath) {
  return atOrBelow(path, from) ? parseForestRelativePath(to + path.slice(from.length)) : path;
}

export type MoveNodeEvidence = {
  kind: "markdown" | "pdf" | "image";
  relativePath: ForestRelativePath;
  revision: DocumentRevision | null;
};

export type MoveImageEvidence = { id: UUID; relativePath: ForestRelativePath; revision: DocumentRevision };

export type MovePlacement = { from: ForestRelativePath; to: ForestRelativePath; entryIdentity?: FilesystemEntryIdentity } & (
  { kind: "file"; entryRevision?: DocumentRevision } |
  { kind: "folder"; entryRevision?: DirectoryFingerprint }
);

function parseMoveNodeEvidence(value: unknown): MoveNodeEvidence[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Invalid pending forest move evidence");
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("relativePath" in entry) || !("revision" in entry) || !("kind" in entry) ||
      (entry.kind !== "markdown" && entry.kind !== "pdf" && entry.kind !== "image")) throw new Error("Invalid pending forest move evidence");
    const relativePath = parseForestRelativePath(entry.relativePath);
    return { relativePath, kind: entry.kind, revision: entry.revision === null ? null : parseDocumentRevision(entry.revision) };
  });
}

function parseMoveImageEvidence(value: unknown, from: ForestRelativePath): MoveImageEvidence[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Invalid pending Image move evidence");
  const paths = new Set<string>();
  const ids = new Set<UUID>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("id" in entry) || !("relativePath" in entry) || !("revision" in entry)) {
      throw new Error("Invalid pending Image move evidence");
    }
    const id = parseUuid(entry.id);
    const relativePath = parseForestRelativePath(entry.relativePath);
    if (!atOrBelow(relativePath, from) || paths.has(comparable(relativePath)) || ids.has(id)) {
      throw new Error("Invalid pending Image move placement");
    }
    paths.add(comparable(relativePath));
    ids.add(id);
    return { id, relativePath, revision: parseDocumentRevision(entry.revision) };
  });
}

export function movePlan(value: unknown) {
  if (!value || typeof value !== "object" || !("from" in value) || !("to" in value) || !("kind" in value) ||
    (value.kind !== "file" && value.kind !== "folder")) throw new Error("Invalid pending forest move");
  const from = explorerPath(value.from), to = explorerPath(value.to);
  const fromParts = from.split("/");
  const toParts = to.split("/");
  const sameName = fromParts.pop() === toParts.pop();
  const sameFolder = fromParts.join("/") === toParts.join("/");
  if (from === to || value.kind === "folder" && atOrBelow(to, from) ||
    !sameName && (value.kind !== "file" || !sameFolder)) throw new Error("Invalid move destination");
  const detach = "detach" in value && value.detach !== undefined ? parseUuid(value.detach) : undefined;
  if (detach && (value.kind !== "file" || !sameName || !fromParts.some(part => part.startsWith("_")) ||
      toParts.some(part => part.startsWith("_")) || !/\.(md|markdown)$/i.test(from))) {
    throw new Error("Invalid pending detached Markdown Document");
  }
  const detachedRevision = detach && "detachedRevision" in value ? parseDocumentRevision(value.detachedRevision) : undefined;
  const detachedIdentity = detach && "detachedIdentity" in value && value.detachedIdentity !== undefined
    ? parseFilesystemEntryIdentity(value.detachedIdentity) : undefined;
  const entryIdentity = "entryIdentity" in value && value.entryIdentity !== undefined ? parseFilesystemEntryIdentity(value.entryIdentity) : undefined;
  const forestIdentity = "forestIdentity" in value && value.forestIdentity !== undefined ? parseFilesystemEntryIdentity(value.forestIdentity) : undefined;
  const rawRevision = "entryRevision" in value ? value.entryRevision : undefined;
  const detachedRedirect = "detachedRedirect" in value && value.detachedRedirect !== undefined
    ? parseMarkdownAnchorKey(value.detachedRedirect) : undefined;
  if (detachedRedirect && !detach) throw new Error("Invalid pending detached Markdown Document redirect");
  const plan = { from, to, detach, detachedRevision, detachedIdentity, detachedRedirect, entryIdentity, forestIdentity,
    sourceNodes: parseMoveNodeEvidence("sourceNodes" in value ? value.sourceNodes : undefined),
    sourceImages: parseMoveImageEvidence("sourceImages" in value ? value.sourceImages : undefined, from) };
  return value.kind === "folder"
    ? { ...plan, kind: "folder" as const, entryRevision: rawRevision === undefined ? undefined : parseDirectoryFingerprint(rawRevision) }
    : { ...plan, kind: "file" as const, entryRevision: rawRevision === undefined ? undefined : parseDocumentRevision(rawRevision) };
}

type ResolvePath = (source: ResourceRef) => ForestRelativePath;
export function refreshChatPaths(chat: ChatRecordV1, resolve: ResolvePath): ChatRecordV1 {
  const reference = chat.reference?.anchor
    ? { ...chat.reference, anchor: refreshAnchorPath(chat.reference.anchor, resolve) }
    : chat.reference;
  return { ...chat, reference, turns: chat.turns.map(turn => {
    const evidence = turn.attempt.evidence;
    let attempt = turn.attempt;
    if (evidence?.sources?.length) {
      const sources = evidence.sources.map(source => source.kind === "local" ? { ...source, anchor: refreshAnchorPath(source.anchor, resolve) } : source);
      attempt = { ...attempt, evidence: { ...evidence, sources } };
    }
    if (attempt.status === "completed" && attempt.markdownFile) {
      const relativePath = resolve(attempt.markdownFile);
      attempt = { ...attempt, markdownFile: { ...attempt.markdownFile, relativePath } };
    }
    return attempt === turn.attempt ? turn : { ...turn, attempt };
  }) };
}
