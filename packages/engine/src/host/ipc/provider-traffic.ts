import type { ForestOperations } from "./forest-router";
import type { ModelCallHistory } from "../services/provider-traffic/history";

export function registerProviderTrafficHandlers({ attributed, history }: Pick<ForestOperations, "attributed"> & { history: ModelCallHistory }) {
  attributed("binary-capture", (current, enabled) => history.binaryCapture(current?.root, enabled));
  attributed("model-calls", async current => {
    const root = current?.root;
    const [app, forest] = await Promise.all([history.list(), root ? history.list(root) : []]);
    return [...forest.map(call => ({ ...call, scope: "forest" as const })), ...app.map(call => ({ ...call, scope: "app" as const }))]
      .sort((a, b) => b.startedAt - a.startedAt);
  });
  attributed("model-call", async (current, id, scope) => {
    const root = current?.root;
    if (scope !== "app" && (scope !== "forest" || !root)) return;
    const record = await history.read(id, scope === "forest" ? root : undefined);
    if (record) return { ...record, scope };
  });
  attributed("clear-model-calls", async (current, scope, includeAttempts = true) => {
    if (scope === "app") return history.clear();
    if (scope !== "forest" || !current) throw new Error("Choose the Forest history to clear");
    if (includeAttempts) {
      // A live Attempt can still append request snapshots as subsequent rounds finish.
      if (current.jobs.activeAnswers) throw new Error("Finish or cancel active Conversation requests before clearing saved diagnostics.");
      await current.store.clearConversationDiagnostics();
    }
    return history.clear(current.root);
  });
}
