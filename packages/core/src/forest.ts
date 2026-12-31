import { v4 as uuid } from "uuid";
import { z } from "zod";

export const MAX_BYTES = 32 * 1024 * 1024;
export const MAX_FILES = 256;

// The first v2 archive keeps File Nodes at the root. Names must remain safe
// to extract on every target, including case-insensitive Windows volumes.
export const fileName = z.string().min(1).max(160)
  .refine(name => name === name.trim() && !name.startsWith(".") &&
    !/[<>:"/\\|?*]/.test(name) && ![...name].some(char => char.charCodeAt(0) < 32) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name), "Choose a portable file name.");

const file = z.strictObject({
  id: z.uuid(),
  name: fileName,
  kind: z.enum(["pdf", "markdown", "image"]),
}).refine(item => kindOf(item.name) === item.kind, "The file type and name must agree.");

const anchor = z.strictObject({
  page: z.number().int().positive(),
  from: z.number().int().nonnegative(),
  quote: z.string().min(1).max(8192),
});

const conversation = z.strictObject({
  id: z.uuid(),
  title: z.string().trim().min(1).max(160),
  parentId: z.uuid(),
  anchor: anchor.optional(),
  turns: z.array(z.strictObject({
    question: z.string().min(1).max(8000),
    answer: z.string().min(1),
    provider: z.literal("mock"),
  })),
});

export const manifest = z.strictObject({
  format: z.literal("drawbridge-v2-preview-1"),
  id: z.uuid(),
  title: z.string().trim().min(1).max(100),
  files: z.array(file).min(1).max(MAX_FILES),
  conversations: z.array(conversation),
}).superRefine((value, ctx) => {
  const names = new Set(value.files.map(item => canonical(item.name)));
  const ids = new Set([...value.files, ...value.conversations].map(item => item.id));
  if (names.size !== value.files.length || ids.size !== value.files.length + value.conversations.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate Forest Node identity or file name." });
  }
  for (const chat of value.conversations) {
    const parent = value.files.find(item => item.id === chat.parentId);
    if (!parent || (chat.anchor && parent.kind !== "pdf")) {
      ctx.addIssue({ code: "custom", message: "The Conversation has an invalid Parent." });
    }
  }
});

export type Anchor = z.infer<typeof anchor>;
export type Conversation = z.infer<typeof conversation>;
export type FileInfo = z.infer<typeof file>;
export type Document = FileInfo & { bytes: Uint8Array };
export type Forest = Omit<z.infer<typeof manifest>, "files"> & { files: Document[] };

export function canonical(name: string) {
  return name.normalize("NFC").toLowerCase();
}

export function kindOf(name: string) {
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.md$/i.test(name)) return "markdown";
  if (/\.(png|jpe?g|webp)$/i.test(name)) return "image";
}

export function makeDocument(name: string, bytes: Uint8Array, id: string = uuid()): Document {
  const result = file.safeParse({ id, name, kind: kindOf(name) });
  if (!result.success) throw new Error("Choose a PDF, Markdown, PNG, JPEG or WebP file with a portable name.");
  if (bytes.length > MAX_BYTES) throw new Error("This file exceeds the 32 MiB Forest limit.");
  if (result.data.kind === "markdown") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("Markdown must use UTF-8.");
    }
  }
  if (result.data.kind === "pdf" && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-")) {
    throw new Error("This file does not contain a PDF.");
  }
  return { ...result.data, bytes };
}

export function addDocument(forest: Forest, document: Document): Forest {
  if (forest.files.some(item => canonical(item.name) === canonical(document.name))) {
    throw new Error("This Forest already contains a file with that name.");
  }
  if (forest.files.length >= MAX_FILES) throw new Error("This Forest has reached the file limit.");
  return { ...forest, files: [...forest.files, document] };
}

export function createForest(title: string, first: Document): Forest {
  return { format: "drawbridge-v2-preview-1", id: uuid(), title, files: [first], conversations: [] };
}

export function exampleForest(pdf: Uint8Array): Forest {
  const paper = makeDocument("Forest networks.pdf", pdf);
  const forest = addDocument(createForest("Forest ecology", paper), makeDocument("Field notes.md",
    new TextEncoder().encode("# Field notes\n\n## What the diagram shows\n\nA fungus can connect several root systems. A connection suggests a possible route for exchange.\n\n## Questions for the field\n\n- What would show that carbon moved along a thread?\n- How might we distinguish transfer through the soil?\n")));
  return {
    ...forest,
    conversations: [{
      id: uuid(),
      title: "Mycorrhizae",
      parentId: paper.id,
      anchor: {
        page: 1,
        from: "Drawbridge Field Guide Forest ecologyThe Wood Wide Web".length,
        quote: "A single fungus can link the roots of several trees.",
      },
      turns: [{
        question: "What does this connection tell us?",
        answer: "A shared fungus gives the trees a possible route for exchanging nutrients. The drawing alone cannot tell us what moved, in which direction, or how much arrived. A tracer experiment could help answer those questions.",
        provider: "mock",
      }],
    }],
  };
}
