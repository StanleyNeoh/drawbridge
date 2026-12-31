import type { ForestOperations } from "./forest-router";
import type { ActiveForest, ForestSessionOwner } from "../services/forest-session";
interface ContextDependencies extends Pick<ForestOperations, "bound"> {
  pdfPageCount: typeof import("../../nodes/research").pdfPageCount;
  webUrl: typeof import("../../shared/forest-contracts").webUrl;
  session: Pick<ForestSessionOwner, "assertCurrent">;
}

export function registerResearchContextHandlers({ bound, pdfPageCount, webUrl, session }: ContextDependencies) {
  bound("research-settings", async (current, ...args) => {
    const [tree, patch, revoke] = args;
    if (tree === null) return current.store.updateResearchSettings(tree, patch, revoke === true);
    const { root } = await current.store.readTree(tree);
    if (root.kind !== "chat") throw new Error("Choose a conversation.");
    await current.store.updateConversationSourceContext(root.chatId, patch.sourceContext?.mode ?? null);
    if (revoke === true) await current.store.updateResearchSettings(tree, {}, true);
  });
  bound("conversation-source-context", (current, id, mode) => current.store.updateConversationSourceContext(id, mode));
  async function pdfSource(current: ActiveForest, id: string) {
    const { resource, content } = await current.store.readResource(id);
    if (resource.kind !== "pdf" || typeof content === "string") throw new Error("Choose a PDF document.");
    return { count: await pdfPageCount(content), revision: resource.revision };
  }
  bound("pdf-page-count", async (current, id) => (await pdfSource(current, id)).count);
  bound("pdf-source-context", async (current, id, context) => {
    if (context === null) return current.store.updatePdfSourceContext(id, null);
    const { resource } = await current.store.readResource(id);
    return current.store.updatePdfSourceContext(id, context, resource.revision);
  });
  bound("open-evidence", async (current, chat, attempt, id, kind) => {
    const record = await current.store.readChat(chat);
    const saved = record.turns.flatMap(turn => [...turn.previousAttempts ?? [], turn.attempt]).find(item => item.id === attempt);
    const evidence = saved?.evidence;
    const url = kind === "image-result"
      ? evidence?.webActivity?.flatMap(item => item.kind === "search" && item.imageSearch ? item.hits : [])
        .find(hit => hit.imageUrl === id)?.imageUrl
      : evidence?.sources?.filter(source => source.kind === "web").find(source => source.id === id)?.url;
    if (!webUrl(url)) throw new Error("Original source unavailable");
    session.assertCurrent(current);
    await import("../../platform/external").then(({ openExternal }) => openExternal(url));
  });
}
