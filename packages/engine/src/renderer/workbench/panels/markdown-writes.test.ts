import { expect, test } from "bun:test";
import { parseDocumentRevision, parseForestRelativePath, parseUuid } from "../../../shared/forest-contracts";
import { createMarkdownWrites } from "./markdown-writes";

test("Markdown saves coalesce only queued text per file and flush the latest draft", async () => {
  const writes = createMarkdownWrites();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const saved: string[] = [];
  function save(id: string, text: string) {
    const file = { kind: "markdown" as const, resourceId: parseUuid(id), relativePath: parseForestRelativePath(id + ".md"),
      revision: parseDocumentRevision("sha256:" + "0".repeat(64)) };
    return writes.save(id, { file, text }, async () => {
      saved.push(text);
      if (text === "first") { started.resolve(); await gate.promise; }
      return undefined;
    });
  }
  const id = crypto.randomUUID();
  void save(id, "first");
  await started.promise;
  for (let i = 0; i < 10; i++) void save(id, String(i));
  await save(crypto.randomUUID(), "independent");
  const pending = writes.flush();
  expect(writes.draft(id)?.text).toBe("9");
  gate.resolve();
  await pending;
  expect(saved).toEqual(["first", "independent", "9"]);
  expect(writes.draft(id)).toBeUndefined();
});
