import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerMarkdownHandlers } from "../../src/host/ipc/markdown";
import { modelSettings } from "../../src/host/services/provider";
import { MockModel } from "../../src/providers/mock/protocol/model";
import { enabledTools } from "../../src/nodes/shared";
import { prepareWritingContext } from "../../src/research/writing/suggestions";
import { markdownSelection, prepareMarkdownTask } from "../../src/research/writing/edits";
import { proposeMarkdownEdits } from "../../src/shared/tool-contracts/propose-markdown-edits";
import { ForestStore } from "../../src/store/forest-store";

for (const change of ["provider", "model", "account", "forest", "cancel"]) {
  test("writing requests cannot be redirected during context preparation after a change of " + change, async () => {
    const root = await mkdtemp(join(tmpdir(), "drawbridge-writing-"));
    const release = Promise.withResolvers<void>();
    try {
      const store = await ForestStore.open(root);
      const { resourceId } = await store.createMarkdown("source.md", "Existing text");
      const { resource } = await store.readResource(resourceId);
      const calls: string[] = [];
      const model = modelSettings(root, new MockModel(0), {
        isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString(),
      }, async url => { calls.push(String(url)); throw new Error("unexpected request"); });
      if (change !== "provider") await model.configure("deepseek-flash", "test-key");
      const handlers = new Map();
      let active = true;
      const current = { store, root, writingRequests: new Map() };
      registerMarkdownHandlers({ bound: (name, fn) => { handlers.set(name, fn); }, model, enabledTools, proposeMarkdownEdits,
        prepareWritingContext, markdownSelection, prepareMarkdownTask,
        session: { assertCurrent() { if (!active) throw new Error("Forest changed"); } },
        dialog: { showMessageBox: async () => ({ response: 1 }) }, getWindow: () => undefined });
      const readingSettings = Promise.withResolvers<void>();
      const readingResource = Promise.withResolvers<void>();
      const settings = store.readSettings.bind(store);
      const read = store.readResource.bind(store);
      store.readSettings = async () => { readingSettings.resolve(); await release.promise; return settings(); };
      store.readResource = async id => { readingResource.resolve(); await release.promise; return read(id); };
      const suggestion = randomUUID(), edit = randomUUID();
      const results = Promise.allSettled([
        handlers.get("complete")(current, "Private draft", "", resourceId, suggestion),
        handlers.get("propose")(current, resourceId, resource.revision, { from: 0, to: 13, quote: "Existing text" }, "Review", edit),
      ]);
      await Promise.all([readingSettings.promise, readingResource.promise]);
      expect(current.writingRequests.size).toBe(2);
      if (change === "provider" || change === "account") await model.configure("deepseek-flash", "different-test-key");
      if (change === "model") {
        await model.configure("deepseek-v4-pro", "");
        await model.configure("deepseek-flash", "");
      }
      if (change === "forest") active = false;
      if (change === "cancel") for (const id of [suggestion, edit]) handlers.get("cancel-proposal")(current, id);
      release.resolve();
      for (const result of await results) {
        expect(result.status).toBe("rejected");
        if (result.status === "rejected") expect(String(result.reason)).toMatch(/changed|abort/i);
      }
      expect(calls).toEqual([]);
      expect(current.writingRequests.size).toBe(0);
    } finally { release.resolve(); await rm(root, { recursive: true, force: true }); }
  });
}
