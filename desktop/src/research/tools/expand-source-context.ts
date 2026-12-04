import { nodeDefinitions } from "../../shared/nodes";
import { allowsPdfPages } from "../../shared/nodes/pdf";
import type { ChatRecordV1 } from "../../shared/forest-contracts";
import type { ResearchToolCall } from "../prompts/research-reply";
import { eligible, maximumContextItems, policy, retrieve, type ResearchResult, type ResearchStore } from "../context/source-context";

export async function expandContext(store: ResearchStore, research: ResearchResult, chat: ChatRecordV1,
  call: Extract<ResearchToolCall, { name: "expand_source_context" }>, signal: AbortSignal) {
  const { unit, from, to } = call.range;
  const label = `${call.sourceId} ${unit} ${from}–${to}`;
  const source = research.history.sources.find(item => item.kind === "local" && item.id === call.sourceId);
  if (source?.kind !== "local" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 ||
    to < from || to - from >= (unit === "page" ? 8 : 200) || research.payload.length >= maximumContextItems) {
    research.history.skipped.push(label + " (outside source scope)");
    return;
  }
  const forest = await store.readManifest();
  const tree = forest.trees.find(item => item.id === chat.treeId);
  const parent = chat.reference?.parent;
  const file = forest.resources.find(item => item.resourceId === source.anchor.source.resourceId && item.revision === source.anchor.revision);
  if (!tree || !file || parent?.id !== file.resourceId || parent.kind !== file.kind ||
    !eligible(file, policy(forest.settings, tree)) || unit !== nodeDefinitions[file.kind].sourceContext.expansionUnit) {
    research.history.skipped.push(label + " (source or revision unavailable)");
    return;
  }
  if (!allowsPdfPages(file.sourceContext, from, to)) {
    research.history.skipped.push(label + " (outside source scope)");
    return;
  }
  try {
    const previous = research.history.skipped.length;
    const supplied = research.payload.length;
    await retrieve(store, research, file, undefined, "resource", "", signal, undefined, 0, call.range);
    if (research.payload.length === supplied && research.history.skipped.length === previous) {
      research.history.skipped.push(label + " (already supplied or empty)");
    }
    (research.history.toolActivity ??= []).push({ label: `Source context · ${file.relativePath} · ${unit} ${from}–${to}`,
      status: previous === research.history.skipped.length ? "completed" : "skipped" });
  } catch {
    signal.throwIfAborted();
    research.history.skipped.push(label + " (range unavailable)");
  }
}
