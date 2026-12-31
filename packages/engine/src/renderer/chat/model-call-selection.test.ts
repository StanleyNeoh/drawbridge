import { expect, test } from "bun:test";
import type { ModelCallSummary } from "../../shared/model-calls";
import { matchesTraffic, type MarkdownTraffic } from "./model-call-selection";

test("Markdown Debug matches retained requests by document ID and direct Conversation, independently of the tab lifetime", () => {
  const selection: MarkdownTraffic = { kind: "markdown", id: "doc", label: "new name.md",
    includesConversation: id => id === "child" };
  const call: ModelCallSummary = { id: "request", provenance: "captured", scope: "forest", startedAt: 1, feature: "Writing suggestion", hasResponse: false };
  expect(matchesTraffic({ ...call, markdownId: "doc", status: "failed" }, selection)).toBe(true);
  expect(matchesTraffic({ ...call, markdownId: "other", initiator: "new name.md" }, selection)).toBe(false);
  expect(matchesTraffic({ ...call, markdownId: "doc", scope: "app" }, selection)).toBe(false);
  expect(matchesTraffic(call, selection)).toBe(false);
  const conversation = { id: "child", label: "Edit" };
  expect(matchesTraffic({ ...call, conversation }, selection)).toBe(true);
  expect(matchesTraffic({ ...call, conversation: { ...conversation, id: "unrelated" } }, selection)).toBe(false);
  expect(matchesTraffic({ ...call, conversation }, { kind: "conversation", conversation, openedAt: 2 })).toBe(false);
  expect(matchesTraffic({ ...call, conversation }, { kind: "conversation", conversation, openedAt: 1 })).toBe(true);
  expect(matchesTraffic(call)).toBe(true);
});
