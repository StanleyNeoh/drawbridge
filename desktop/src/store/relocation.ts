import { parseDocumentRevision, parseForestRelativePath, parseUuid, type ChatRecordV1, type ForestRelativePath, type PassageAnchorV1,
  type ResourceRef } from "../shared/forest-contracts";

export const moveJournal = ".meta/move-entry.pending.json";

export function explorerPath(value: unknown) {
  const path = parseForestRelativePath(value);
  if (path.split("/").some(part => /^\.(git|hg|svn)$/i.test(part))) throw new Error("Reserved forest path");
  return path;
}

const comparable = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
export function atOrBelow(path: string, folder: string) {
  return comparable(path) === comparable(folder) || comparable(path).startsWith(comparable(folder) + "/");
}

export function movedPath(path: ForestRelativePath, from: ForestRelativePath, to: ForestRelativePath) {
  return atOrBelow(path, from) ? parseForestRelativePath(to + path.slice(from.length)) : path;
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
  const detachedIdentity = detach && "detachedIdentity" in value ? value.detachedIdentity : undefined;
  if (detachedIdentity !== undefined && (typeof detachedIdentity !== "string" || !/^\d+:\d+$/.test(detachedIdentity))) {
    throw new Error("Invalid pending detached Markdown Document identity");
  }
  return { from, to, kind: value.kind, detach, detachedRevision, detachedIdentity };
}

type ResolvePath = (source: ResourceRef) => ForestRelativePath;
export function refreshAnchorPath<A extends PassageAnchorV1>(anchor: A, resolve: ResolvePath): A {
  if (!("source" in anchor)) return anchor;
  const relativePath = resolve(anchor.source);
  return relativePath === anchor.source.relativePath ? anchor : { ...anchor, source: { ...anchor.source, relativePath } };
}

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
    if (attempt.status === "completed" && attempt.cheatsheet) {
      const relativePath = resolve(attempt.cheatsheet);
      attempt = { ...attempt, cheatsheet: { ...attempt.cheatsheet, relativePath } };
    }
    if (attempt.status === "completed" && attempt.markdownFile) {
      const relativePath = resolve(attempt.markdownFile);
      attempt = { ...attempt, markdownFile: { ...attempt.markdownFile, relativePath } };
    }
    return attempt === turn.attempt ? turn : { ...turn, attempt };
  }) };
}
