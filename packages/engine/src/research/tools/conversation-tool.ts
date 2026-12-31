import type { z } from "zod";
import type { ConversationToolDefinition, ResearchToolCall } from "../../shared/tool-contracts";
import type { ConversationMarkdownEdit, ForestReference, ResourceRecord } from "../../shared/forest-contracts";
import type { DocumentToolEvidence } from "../../nodes/research-types";
import type { RequestedPdfPages } from "../../shared/tool-contracts/request-anchor-context";
import type { ImageOcrOutput, RecognizeImage } from "./ocr-to-markdown";

export interface ConversationToolSource extends DocumentToolEvidence {
  readonly reference?: ForestReference;
  readonly canRecognizeImage?: boolean;
}

export interface ConversationToolContext extends ConversationToolSource {
  readonly signal: AbortSignal;
  readonly readResource: (id: string) => Promise<{ resource: ResourceRecord; content: string | Uint8Array }>;
  readonly recognizeImage?: RecognizeImage;
}

export type ConversationToolOutcome =
  | { kind: "request-anchor-context"; range: RequestedPdfPages }
  | { kind: "markdown-file"; title: string; content: string; sourceImage?: ImageOcrOutput }
  | { kind: "markdown-edit"; edit: ConversationMarkdownEdit;
    extraction?: { path: ResourceRecord["relativePath"]; content: string; source: ResourceRecord } };

export interface ConversationTool {
  readonly definition: ConversationToolDefinition;
  isAvailable(source: ConversationToolSource): boolean;
  execute(input: unknown, context: ConversationToolContext): Promise<ConversationToolOutcome>;
}

export abstract class ValidatedConversationTool<Schema extends z.ZodType<ResearchToolCall>> implements ConversationTool {
  protected constructor(readonly definition: ConversationToolDefinition<Schema>) {}

  isAvailable(_source: ConversationToolSource): boolean { return true; }

  async execute(input: unknown, context: ConversationToolContext): Promise<ConversationToolOutcome> {
    context.signal.throwIfAborted();
    return this.run(this.definition.schema.parse(input), context);
  }

  protected abstract run(input: z.output<Schema>, context: ConversationToolContext):
    ConversationToolOutcome | Promise<ConversationToolOutcome>;
}
