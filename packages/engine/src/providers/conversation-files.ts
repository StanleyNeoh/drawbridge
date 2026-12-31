import { attachmentFileIssue, attachmentRequestIssue, isDeepSeekStoredImage } from "../shared/attachment-eligibility";
import type { ModelProviderId } from "../shared/model-catalog";
import type { ModelFile, ModelFileIdentity, ModelFileReference } from "../shared/model-files";
import { UnavailableModelFile, type AttachmentRequest } from "../shared/provider";

export async function resolveConversationFiles(provider: ModelProviderId, files: readonly ModelFileIdentity[],
  read: (id: string) => Promise<ModelFile>, { signal, inlineImages }: AttachmentRequest = {}): Promise<ModelFileReference[]> {
  const resolved = new Map<string, ModelFile>();
  const ordered: ModelFile[] = [];
  for (const reference of files) {
    signal?.throwIfAborted();
    if (reference.provider !== provider) throw new UnavailableModelFile("This file belongs to a different Provider.", reference);
    let file = resolved.get(reference.id);
    if (!file) {
      try { file = await read(reference.id); }
      catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : "This file is unavailable.";
        throw new UnavailableModelFile(message, reference);
      }
      const issue = attachmentFileIssue(provider, file);
      if (issue) throw new UnavailableModelFile(issue, file);
      resolved.set(reference.id, file);
    }
    ordered.push(file);
  }
  const issue = attachmentRequestIssue(provider, ordered, inlineImages);
  if (issue) throw new UnavailableModelFile(issue);
  return ordered.map(file => ({ id: file.id, filename: file.filename, provider,
    ...(provider === "deepseek" && isDeepSeekStoredImage(file) && { content: "image" }),
  }));
}
