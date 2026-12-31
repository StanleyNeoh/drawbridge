import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { diffArrays } from "diff";
import { parseDocumentRevision, type DocumentRevision, type ForestRelativePath, type ResourceRecord } from "../shared/forest-contracts";
import type { ForestFiles } from "./files";

function nonUtf8Encoding(bytes: Buffer): "utf-16le" | "utf-16be" | "binary" | "windows-1252" | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  if (bytes.includes(0)) return "binary";
  if (!isUtf8(bytes)) return "windows-1252";
}

export function document(bytes: Buffer, kind: ResourceRecord["kind"]) {
  const encoding = kind === "markdown" && nonUtf8Encoding(bytes);
  const content = kind === "markdown"
    ? (encoding && encoding !== "binary" ? new TextDecoder(encoding).decode(bytes) : bytes.toString("utf8")).replace(/\r\n?/g, "\n")
    : bytes;
  // Distinct invalid byte sequences can decode to the same text.
  const digest = createHash("sha256").update(encoding ? bytes : content).digest("hex");
  return { content, revision: parseDocumentRevision("sha256:" + digest), encoding: encoding || undefined } as const;
}

export async function assertEditableMarkdown(files: ForestFiles, path: string, bytes: Buffer) {
  if (nonUtf8Encoding(bytes)) throw new Error("This Markdown document is not UTF-8. Open it read-only and save a UTF-8 copy.");
  if (!await files.documentMode(path)) throw new Error("This Markdown document is read-only. Save a copy to edit it.");
}

// CodeMirror works in LF offsets. Retain original line endings, including in mixed files.
export function markdownReplacement(bytes: Buffer, text: string) {
  if (nonUtf8Encoding(bytes)) throw new Error("Cannot overwrite non-UTF-8 Markdown.");
  if (text.includes("\0") || /[\uD800-\uDFFF]/u.test(text)) throw new Error("Invalid Markdown text.");
  const original = bytes.toString("utf8");
  let normalized = text.replace(/\r\n?/g, "\n");
  if (original.startsWith("\uFEFF") && !normalized.startsWith("\uFEFF")) normalized = "\uFEFF" + normalized;
  if (!original.includes("\r")) return normalized;
  const endings = original.match(/\r\n?|\n/g)!;
  if (endings.every(ending => ending === endings[0])) return normalized.replaceAll("\n", endings[0]);
  const changes = diffArrays(original.split(/\r\n?|\n/), normalized.split("\n"), { maxEditLength: 2048 });
  if (!changes) throw new Error("Too many changes to safely preserve mixed line endings. Save a copy instead.");
  const result: string[] = [];
  let line = 0, replaced: string[] = [];
  for (const change of changes) {
    if (change.removed) {
      replaced = endings.slice(line, line + change.count);
      line += change.count;
      continue;
    }
    for (const [i, value] of change.value.entries()) {
      const ending = change.added ? replaced[i] : endings[line++];
      result.push(value, ending ?? endings[0]);
    }
    replaced = [];
  }
  result.pop();
  return result.join("");
}

export async function replaceMarkdown(files: ForestFiles, path: ForestRelativePath, bytes: Buffer, text: string,
  prepare?: (revision: DocumentRevision) => Promise<void>) {
  const replacement = markdownReplacement(bytes, text);
  await assertEditableMarkdown(files, path, bytes);
  const { revision } = document(Buffer.from(replacement), "markdown");
  await prepare?.(revision);
  await files.write(path, replacement, { replaceDocument: true, beforeCommit: async () => {
    if (!bytes.equals(await files.read(path))) throw new Error("Markdown changed while saving");
  } });
  return revision;
}
