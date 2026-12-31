import type { ActiveForest } from "../services/forest-session";
import type { ForestOperations } from "./forest-router";
import { randomUUID } from "node:crypto";
import type { modelSettings } from "../services/provider";
import { confirmPublication, type PublicationHost } from "./publication";

interface MarkdownDependencies extends Pick<ForestOperations, "bound">, PublicationHost {
  model: Pick<ReturnType<typeof modelSettings>, "propose" | "complete" | "conversationDestination">;
  prepareWritingContext: typeof import("../../research/writing/suggestions").prepareWritingContext;
  enabledTools: typeof import("../../nodes/shared").enabledTools;
  proposeMarkdownEdits: typeof import("../../shared/tool-contracts/propose-markdown-edits").proposeMarkdownEdits;
  markdownSelection: typeof import("../../research/writing/edits").markdownSelection;
  prepareMarkdownTask: typeof import("../../research/writing/edits").prepareMarkdownTask;
}

export function registerMarkdownHandlers(host: MarkdownDependencies) {
  const { bound, model, enabledTools, proposeMarkdownEdits, markdownSelection, prepareMarkdownTask, prepareWritingContext } = host;
  function admit(current: ActiveForest, requestId: string) {
    if (current.writingRequests.has(requestId)) throw new Error("Invalid writing request");
    const destination = model.conversationDestination();
    if (destination.switching) throw new Error("Provider is switching. Try again.");
    const controller = new AbortController();
    current.writingRequests.set(requestId, controller);
    return {
      signal: controller.signal,
      check() {
        controller.signal.throwIfAborted();
        host.session.assertCurrent(current);
        const active = model.conversationDestination();
        if (active.switching || active.generation !== destination.generation || active.revision !== destination.revision ||
          active.modelSelectionVersion !== destination.modelSelectionVersion)
          throw new Error("The Provider or Model changed. Request the writing assistance again.");
      },
      finish() { current.writingRequests.delete(requestId); },
    };
  }
  bound("complete", async (current, prefix, suffix, markdownId, requestId = randomUUID()) => {
    const request = admit(current, requestId);
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
      const context = await prepareWritingContext(current.store, markdownId, prefix, suffix, signal);
      signal.throwIfAborted();
      request.check();
      const result = await model.complete(context, { root: current.root, markdownId }, signal);
      signal.throwIfAborted();
      request.check();
      return result;
    } finally { request.finish(); }
  });
  bound("write-markdown", (current, id, revision, text) => current.store.writeMarkdown(id, revision, text));
  bound("recover-markdown", async (current, id, text) => {
    const { forest } = await current.store.snapshot();
    const file = forest.resources.find(item => item.kind === "markdown" && item.resourceId === id);
    if (!file) throw new Error("Unknown Markdown source");
    const stem = file.relativePath.replace(/\.(?:md|markdown)$/i, "");
    return current.store.createMarkdown(stem + ".recovered-" + randomUUID() + ".md", text);
  });
  bound("propose", async (current, id, revision, selection, instruction, requestId) => {
    if (typeof instruction !== "string" || !instruction.trim()) throw new Error("Enter a Markdown edit request.");
    const request = admit(current, requestId);
    try {
      const { settings } = await current.store.readManifest();
      if (!enabledTools("markdown", settings.toolPreferences).includes(proposeMarkdownEdits.name))
        throw new Error("Enable Markdown edit proposals in Settings to request edits.");
      const opened = await current.store.readResource(id);
      const { resource, content } = opened;
      request.check();
      if ("readOnly" in opened && opened.readOnly) throw new Error("Open an editable copy before requesting Markdown changes.");
      if (typeof content !== "string" || resource.revision !== revision) throw new Error("File changed. Reopen the current version before requesting edits.");
      const reply = await model.propose({
        document: { revision, text: content, relativePath: resource.relativePath },
        selection: markdownSelection(content, selection), messages: [{ role: "user", text: instruction }],
      }, request.signal, { root: current.root, markdownId: id });
      request.check();
      if (reply.status !== "completed") throw new Error(reply.status === "failed" && reply.statusMessage || "Edit request failed.");
      return await prepareMarkdownTask(current.store, resource, reply.answer, request.signal, confirmPublication(host, current));
    } finally { request.finish(); }
  });
  bound("review-markdown-edit", (current, ...args) => current.store.reviewMarkdownEdit(...args));
  bound("cancel-proposal", (current, requestId) => current.writingRequests.get(requestId)?.abort());
}
