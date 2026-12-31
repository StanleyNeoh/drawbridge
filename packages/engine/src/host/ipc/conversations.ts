import { confirmPublication, type PublicationHost } from "./publication";
import type { ActiveForest } from "../services/forest-session";
import type { ForestOperations } from "./forest-router";
import type { ConversationHistory } from "../../research/conversation/history";
import type { ChatRecordV1 } from "../../shared/forest-contracts";
import type { modelSettings } from "../services/provider";

type ProviderHost = ReturnType<typeof modelSettings>;
type Destination = ReturnType<ProviderHost["conversationDestination"]>;
interface ConversationHost extends Pick<ForestOperations, "bound">, PublicationHost {
  model: ProviderHost;
}

export function registerConversationHandlers(host: ConversationHost) {
  const { bound, model, session, dialog, getWindow } = host;
  // Keep only message identities and revisions. An approval for the selected
  // message must not authorize expanding a Branch to the entire Parent history.
  type Consent = { destination: Destination; inherited: Set<string> };
  const destinations = new WeakMap<object, Map<string, Consent>>();
  function savedProvider(chat: ChatRecordV1) {
    for (const turn of chat.turns.toReversed()) {
      for (const attempt of [turn.attempt, ...turn.previousAttempts?.toReversed() ?? []]) {
        const provider = attempt.requests?.at(-1)?.provider ?? attempt.provider;
        if (provider) return provider;
      }
    }
  }
  async function confirmDestination(current: ActiveForest, context: { chat: ChatRecordV1; history: ConversationHistory }, destination: Destination) {
    let known = destinations.get(current.store);
    if (!known) destinations.set(current.store, known = new Map());
    const { chat, history } = context;
    const imageAnchor = chat.reference?.anchor;
    if (destination.imageIssue && (chat.reference?.parent.kind === "image" || imageAnchor?.kind === "pdf-region" || imageAnchor?.kind === "image-region")) {
      throw new Error(destination.imageIssue);
    }
    const previous = known.get(chat.id);
    const saved = savedProvider(chat);
    const differs = (prior: Destination) => prior.provider !== destination.provider ||
      prior.generation !== destination.generation || prior.revision !== destination.revision;
    const inherited = history.messages.filter(message => message.chatId !== chat.id);
    const keys = inherited.map(({ chatId, record }) => chatId + "/" + record.id + "/" + record.revision);
    const newHistory = keys.some(key => !previous?.inherited.has(key));
    const inheritedChange = newHistory && (history.parentProviders.some(provider => provider !== destination.provider) ||
      inherited.some(message => {
        const parent = known.get(message.chatId);
        return parent ? differs(parent.destination) : destination.generation > 0;
      }));
    const hasPriorTurn = chat.turns.length > 1 || chat.turns[0]?.attempt.status !== "queued" ||
      !!chat.turns[0]?.previousAttempts?.length;
    const changed = inheritedChange || (previous ? differs(previous.destination)
      : saved ? saved !== destination.provider || destination.generation > 0
      : hasPriorTurn && destination.provider !== "mock");
    if (changed) {
      const included = ["Your question"];
      if (history.messages.length > 1) {
        const includesParent = history.messages.some(message => message.chatId !== chat.id);
        included.push(includesParent ? "Conversation history (including the Parent Conversation)" : "Conversation history");
      }
      if (history.parentDocument) included.push("Anchor Context from the Parent document");
      const files = history.messages.flatMap(message => message.modelFiles);
      if (files.length) included.push("Attachments (" + files.length + ")");
      const window = getWindow();
      if (!window || window.isDestroyed?.()) throw new Error("Question not sent. Reopen the Conversation and try again.");
      const { response } = await dialog.showMessageBox(window, {
        type: "question", title: "Confirm Conversation destination",
        message: "Send this Conversation to " + destination.providerLabel + "?",
        detail: "Provider: " + destination.providerLabel + "\nModel: " + destination.modelLabel + " (" + destination.model + ")\n\nIncluded context:\n" +
          included.map(text => "• " + text).join("\n") + "\n\nYour Conversation will be shared with this Provider when you send.",
        buttons: ["Send to " + destination.providerLabel, "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
      });
      if (response !== 0) throw new Error("Question not sent. The Provider change was not confirmed.");
    }
    session.assertCurrent(current);
    const active = model.conversationDestination();
    if (active.switching || active.modelSelectionVersion !== destination.modelSelectionVersion ||
        active.revision !== destination.revision || active.generation !== destination.generation) {
      throw new Error("Question not sent. The Provider or Model changed. Send again to confirm the new destination.");
    }
    const approved = previous && !differs(previous.destination) ? previous.inherited : new Set<string>();
    for (const key of keys) approved.add(key);
    known.set(chat.id, { destination, inherited: approved });
  }
  bound("send-question", async (current, { target, question, scope, attachments: selected = [] }) => {
    const account = model.filesAccount();
    const destination = model.conversationDestination();
    if (selected.some(file => file.provider !== account.provider || file.revision !== account.revision)) {
      throw new Error("The Provider account changed. Select the files again.");
    }
    const unique = [...new Map(selected.map(file => [file.id, file])).values()];
    const files = await model.resolveAttachments(unique, current.root, account.revision);
    function assertCurrent(fileCount: number) {
      session.assertCurrent(current);
      if (!fileCount) return;
      if (model.filesAccount().revision !== account.revision) {
        throw new Error("The Provider account changed. Select the files again.");
      }
      if (model.status().model !== destination.model) throw new Error("The Model changed. Select the files again.");
    }
    assertCurrent(files.length);
    return model.startConversation(attempt => current.jobs.sendQuestion({ target, question, scope, attachments: files }, async (references, context) => {
      if (references.length > files.length) await model.resolveAttachments(references, current.root, account.revision);
      assertCurrent(references.length);
      await confirmDestination(current, context, destination);
    }, { ...attempt, confirmPublication: confirmPublication(host, current) }), destination);
  });
  bound("cancel", (current, id) => current.jobs.cancel(id));
  bound("retry", async (current, chatId, questionId, attemptId) => {
    try {
      const destination = model.conversationDestination();
      const { revision } = destination;
      const receipt = await model.startConversation(attempt => current.jobs.retry(chatId, questionId, attemptId, async (files, context) => {
        await model.resolveAttachments(files, current.root, revision);
        session.assertCurrent(current);
        if (revision !== model.filesAccount().revision) throw new Error("The Provider account changed. Try again.");
        await confirmDestination(current, context, destination);
      }, { ...attempt, confirmPublication: confirmPublication(host, current) }), destination);
      return { kind: "started" as const, ...receipt };
    } catch (error) {
      if (error instanceof Error && error.name === "UnavailableModelFile") return { kind: "attachment-unavailable" as const, message: error.message };
      throw error;
    }
  });
}
