import { openAsBlob } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { modelFilePurposes, type ModelFile, type ModelFilesPage } from "../../../shared/model-files";
import type { ProviderTransport } from "../../traffic";

interface FilesCredential {
  key: string;
  signal: AbortSignal;
}

const origin = "https://api.deepseek.com";
const fileId = z.string().regex(/^file-api-[a-z0-9_-]{1,248}$/i);
const purpose = z.enum(modelFilePurposes);
const file = z.object({
  id: fileId,
  object: z.literal("file"),
  filename: z.string().min(1).max(512),
  purpose,
  bytes: z.int().nonnegative(),
  created_at: z.int().nonnegative(),
  expires_at: z.int().nonnegative().nullish(),
});
const listResponse = z.object({
  object: z.literal("list"),
  data: z.array(file).max(1_000),
  last_id: z.string().nullish(),
  has_more: z.boolean(),
});
const listQuery = z.strictObject({
  after: fileId.optional(),
  limit: z.int().min(1).max(1_000).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  purpose: purpose.optional(),
});
const uploadOptions = z.strictObject({
  purpose,
  expiresAfterSeconds: z.int().min(3_600).max(2_592_000).optional(),
});
const deletion = z.object({ id: fileId, object: z.literal("file"), deleted: z.literal(true) });
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)));
const messagesFile = z.object({
  id: fileId, type: z.literal("file"), filename: z.string().min(1).max(512),
  size_bytes: z.int().nonnegative(), created_at: timestamp, mime_type: z.string(),
  purpose: purpose.optional(), expires_at: timestamp.nullish(),
});
const messagesList = listResponse.omit({ object: true }).extend({ data: z.array(messagesFile).max(1_000) });
const messagesDeletion = z.object({ id: fileId, type: z.literal("file_deleted") });

function parse<T>(schema: z.ZodType<T>, value: unknown, message: string) {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(message);
  return result.data;
}

function metadata(value: z.infer<typeof file>): ModelFile {
  return {
    id: value.id, filename: value.filename, purpose: value.purpose, bytes: value.bytes, createdAt: value.created_at,
    ...(value.expires_at == null ? {} : { expiresAt: value.expires_at }),
  };
}
function messagesMetadata(value: z.infer<typeof messagesFile>): ModelFile {
  return { id: value.id, filename: value.filename, purpose: value.purpose, bytes: value.size_bytes,
    mediaType: value.mime_type, createdAt: Math.floor(Date.parse(value.created_at) / 1000),
    ...(value.expires_at == null ? { expiryUnknown: true } : { expiresAt: Math.floor(Date.parse(value.expires_at) / 1000) }),
  };
}

const responseErrors: Partial<Record<number, string>> = {
  400: "DeepSeek rejected the file request. Check the file format, purpose, and expiration.",
  401: "DeepSeek did not accept the configured API key.",
  402: "The DeepSeek account has insufficient balance.",
  403: "DeepSeek denied access with the configured API key.",
  404: "This file was deleted, expired, or is unavailable to this DeepSeek account.",
  413: "This file exceeds DeepSeek's size limit for its format or purpose.",
  422: "DeepSeek could not process the file. Check its format and purpose.",
  429: "DeepSeek's file request limit was reached. Try again later.",
};
const badResponse = "DeepSeek returned an invalid file response.";

export function deepSeekFiles(transport: ProviderTransport, getCredential: (revision: unknown) => FilesCredential,
  useMessages: () => boolean = () => false) {
  const endpoint = (messages: boolean) => origin + (messages ? "/anthropic/v1/files" : "/files");
  async function request<T>(url: string, init: RequestInit, schema: z.ZodType<T>, credential: FilesCredential, messages: boolean) {
    const timeout = AbortSignal.timeout(init.method === "POST" ? 600_000 : 60_000);
    const signal = AbortSignal.any([credential.signal, timeout]);
    let response: Response;
    try {
      signal.throwIfAborted();
      response = await transport(url, {
        ...init, signal, redirect: "error",
        headers: messages ? { "x-api-key": credential.key, "anthropic-beta": "files-api-2025-04-14" }
          : { Authorization: "Bearer " + credential.key },
      });
    } catch {
      credential.signal.throwIfAborted();
      if (timeout.aborted) throw new Error("DeepSeek's file request timed out.");
      throw new Error("Could not connect to the DeepSeek Files API.");
    }
    credential.signal.throwIfAborted();
    if (!response.ok) throw new Error(responseErrors[response.status] ?? "The DeepSeek Files API is unavailable.");
    const body: unknown = await response.json().catch(() => undefined);
    credential.signal.throwIfAborted();
    if (timeout.aborted) throw new Error("DeepSeek's file request timed out.");
    return parse(schema, body, badResponse);
  }

  return {
    async list(revision: unknown, query: unknown = {}): Promise<ModelFilesPage> {
      const filters = parse(listQuery, query, "Invalid DeepSeek file listing options.");
      const messages = useMessages();
      const url = new URL(endpoint(messages));
      for (const [name, value] of Object.entries(filters)) {
        if (value === undefined || (messages && (name === "order" || name === "purpose"))) continue;
        url.searchParams.set(messages && name === "after" ? "after_id" : name, String(value));
      }
      const credential = getCredential(revision);
      const page = messages
        ? await request(url.href, { method: "GET" }, messagesList, credential, true)
        : await request(url.href, { method: "GET" }, listResponse, credential, false);
      const files = page.data.map(item => "type" in item ? messagesMetadata(item) : metadata(item));
      if (!page.has_more) return { files };
      if (!page.last_id || page.last_id === filters.after || page.last_id !== files.at(-1)?.id)
        throw new Error("DeepSeek did not return a valid next page cursor.");
      return { files, nextCursor: page.last_id };
    },
    async read(revision: unknown, value: unknown): Promise<ModelFile> {
      const id = parse(fileId, value, "Invalid DeepSeek file ID.");
      const messages = useMessages();
      const credential = getCredential(revision);
      const url = endpoint(messages) + "/" + id;
      const result = messages ? await request(url, { method: "GET" }, messagesFile, credential, true)
        : await request(url, { method: "GET" }, file, credential, false);
      if (result.id !== id) throw new Error(badResponse);
      return "type" in result ? messagesMetadata(result) : metadata(result);
    },
    async upload(
      revision: unknown, options: unknown, chooseFile: () => Promise<string | undefined>,
    ): Promise<ModelFile | null> {
      const upload = parse(uploadOptions, options, "Choose a file purpose and an optional expiration from 1 hour to 30 days.");
      const messages = useMessages();
      const credential = getCredential(revision);
      const source = await chooseFile();
      credential.signal.throwIfAborted();
      if (!source) return null;
      const filename = path.basename(source);
      if (Buffer.byteLength(filename) > 512) throw new Error("DeepSeek file names can be at most 512 bytes.");
      const blob = await openAsBlob(source).catch(() => {
        throw new Error("Could not read the selected file.");
      });
      if (blob.size > 100 * 1024 * 1024) throw new Error("The selected file exceeds DeepSeek's 100 MiB maximum.");
      const body = new FormData();
      body.append("purpose", upload.purpose);
      if (upload.expiresAfterSeconds !== undefined) {
        body.append("expires_after[anchor]", "created_at");
        body.append("expires_after[seconds]", String(upload.expiresAfterSeconds));
      }
      body.append("file", new File([blob], filename));
      const url = endpoint(messages);
      if (messages) return { ...messagesMetadata(await request(url, { method: "POST", body }, messagesFile, credential, true)), purpose: upload.purpose };
      return metadata(await request(url, { method: "POST", body }, file, credential, false));
    },
    async remove(revision: unknown, value: unknown): Promise<void> {
      const id = parse(fileId, value, "Invalid DeepSeek file ID.");
      const messages = useMessages();
      const url = endpoint(messages) + "/" + id;
      const credential = getCredential(revision);
      const result = messages ? await request(url, { method: "DELETE" }, messagesDeletion, credential, true)
        : await request(url, { method: "DELETE" }, deletion, credential, false);
      if (result.id !== id) throw new Error(badResponse);
    },
  };
}
