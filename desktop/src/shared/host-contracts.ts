import type {
  ChatAttemptV1,
  ChatParentV1,
  ChatRecordV1,
  DocumentRevision,
  ForestManifestV1,
  ForestSettings,
  QuestionContext,
  QuotedRange,
  ResourceRecord,
  ResourceRef,
  TreeRecordV1,
  UUID,
} from "./forest-contracts";
import type { MarkdownProviderAnswer, ProviderReply } from "./provider-contracts";

interface ForestSession {
  sessionId: UUID;
  name: string;
  directory: string;
  forest: ForestManifestV1;
}

interface ForestCommand {
  sessionId: UUID;
}

type ChatTarget = ChatParentV1 | { kind: "standalone" } | { kind: "continue"; chatId: UUID };

interface QuestionReceipt {
  chatId: UUID;
  questionId: UUID;
  attemptId: UUID;
}

type PermissionDecision =
  | { kind: "deny" }
  | { kind: "allow-this-attempt" }
  | { kind: "allow-this-tree" }
  | { kind: "allow-web-query"; query: string };

export type HostOperations = {
  "forest.choose": { input: null; output: ForestSession | null };
  "resource.read": {
    input: ForestCommand & { resourceId: UUID };
    output: { resource: ResourceRecord; content: string | Uint8Array };
  };
  "markdown.write": {
    input: ForestCommand & { resourceId: UUID; expectedRevision: DocumentRevision; text: string };
    output: DocumentRevision;
  };
  "markdown.propose": {
    input: ForestCommand & {
      resourceId: UUID;
      expectedRevision: DocumentRevision;
      instruction: string;
    } & ({ kind: "start"; selection: QuotedRange } | { kind: "refine"; taskId: UUID });
    output: { taskId: UUID; attemptId: UUID };
  };
  "chat.read": { input: ForestCommand & { chatId: UUID }; output: ChatRecordV1 };
  "chat.ask": {
    input: ForestCommand & { target: ChatTarget; question: string; context: QuestionContext };
    output: QuestionReceipt;
  };
  "chat.retry": {
    input: ForestCommand & { chatId: UUID; questionId: UUID; expectedAttemptId: UUID };
    output: QuestionReceipt;
  };
  "attempt.cancel": { input: ForestCommand & { attemptId: UUID }; output: void };
  "settings.update-forest": { input: ForestCommand & { settings: ForestSettings }; output: ForestSettings };
  "settings.update-tree": {
    input: ForestCommand & { treeId: UUID; overrides: Partial<ForestSettings> };
    output: TreeRecordV1;
  };
  "permissions.reply": { input: ForestCommand & { promptId: UUID; decision: PermissionDecision }; output: void };
  "permissions.revoke-tree-approval": { input: ForestCommand & { treeId: UUID }; output: TreeRecordV1 };
};

export type HostEvent = { sessionId: UUID } & (
  | { type: "chat.attempt-updated"; chatId: UUID; questionId: UUID; attempt: ChatAttemptV1 }
  | {
    type: "markdown.proposal-finished";
    resourceId: UUID;
    taskId: UUID;
    attemptId: UUID;
    reply: ProviderReply<MarkdownProviderAnswer>;
  }
  | {
    type: "permissions.prompt";
    promptId: UUID;
    attemptId: UUID;
    prompt: { kind: "other-resources"; resources: ResourceRef[] } | { kind: "web-query"; query: string };
  }
);

export type HostResult<Value> =
  | { ok: true; value: Value }
  | { ok: false; code: "invalid-input" | "unavailable" | "conflict" | "denied" | "io-error" };

export interface DesktopHost {
  invoke<Operation extends keyof HostOperations>(
    operation: Operation,
    input: HostOperations[Operation]["input"],
  ): Promise<HostResult<HostOperations[Operation]["output"]>>;
  subscribe(listener: (event: HostEvent) => void): () => void;
}
