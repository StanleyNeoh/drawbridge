import * as services from "../host-services";
import type { WorkspacePorts } from "../ports";
import { registerProviderHandlers } from "./provider";
import { registerProviderMediaHandlers } from "./provider-media";
import { registerForestSessionHandlers } from "./forest-session";
import { registerFileImportHandlers } from "./file-import";

export function registerForestHandlers(profile: string, ports: WorkspacePorts) {
  const { dialog, owner, credentials, registry, trusted, beforeSwitch, clipboard } = ports;
  const getWindow = () => owner.isDestroyed() ? undefined : owner;
  const { ForestStore, ConversationJobs, ForestDiscovery, ModelCallHistory, WebResearchJobs, WebResearchRecords, webUrl,
    pdfPageCount, enabledTools, proposeMarkdownEdits, markdownSelection, prepareMarkdownTask, operationInputs } = services;
  const history = new ModelCallHistory(() => getWindow()?.notify("model-calls:changed"), profile);
  const model = services.modelSettings(profile, ports.localModel, credentials, ports.transport, history, undefined, {}, ports.answerFinished);
  let media: ReturnType<typeof registerProviderMediaHandlers>;
  let uploads: ReturnType<typeof registerProviderHandlers>;
  const session = services.createForestSession({ profile, model, history, ForestStore, ConversationJobs, ForestDiscovery, WebResearchJobs, WebResearchRecords,
    initializeForest: ports.initializeForest, workspaceLocation: ports.workspaceLocation,
    onSwitch: active => { media.cancelSession(active); uploads.releaseSession(active); } });
  const { handle, bound, attributed, verify } = services.registerForestOperations({ ipcMain: registry, trusted, session, inputs: operationInputs });
  registerForestSessionHandlers({ handle, bound, session, dialog, getWindow, profile, packaged: true, beforeSwitch, appRoot: "/samples" });
  services.registerProviderTrafficHandlers({ attributed, history });
  uploads = registerProviderHandlers({ handle, bound, attributed, model, getWindow, getPickerWindow: getWindow, dialog, session, cancelWork: async () => {
    media.cancelAll();
    await session.cancelAll();
  } });
  media = registerProviderMediaHandlers({ bound, model, dialog, getWindow, session });
  services.registerForestNodeHandlers({ bound });
  registerFileImportHandlers({ bound, clipboard, dialog, getWindow, beforeReplace: ports.save,
    assertCurrent: current => session.current(current.sessionId) });
  services.registerDiscoveryHandlers({ bound });
  services.registerWebResearchHandlers({ bound, session });
  services.registerMarkdownHandlers({ bound, model, session, dialog, getWindow, enabledTools, proposeMarkdownEdits, markdownSelection, prepareMarkdownTask,
    prepareWritingContext: services.prepareWritingContext });
  services.registerConversationHandlers({ bound, model, session, dialog, getWindow });
  services.registerResearchContextHandlers({ bound, pdfPageCount, webUrl, session });
  services.registerForestLayoutHandlers({ bound });
  verify();
  return {
    closeRemote: session.closeRemote,
    hasActiveJobs: () => history.activeCount > 0 || media.activeCount > 0 || session.hasActiveJobs(),
    async cancelAll() {
      media.cancelAll();
      const traffic = history.cancelAll();
      try { await session.shutdown(); }
      catch (error) {
        await traffic;
        history.resume();
        throw error;
      }
      await traffic;
    },
  };
}
