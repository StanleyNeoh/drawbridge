import type { WorkspaceOwner, Dialog, OpenDialogOptions } from "../ports";
import type { ForestOperations } from "./forest-router";
import type { ForestSessionOwner } from "../services/forest-session";
import path from "node:path";
import workspaceLocations from "../../../configs/workspace-locations.json" with { type: "json" };
import { resolveExampleFolder, seedExample } from "../services/example-bootstrap";

interface SessionDependencies extends Pick<ForestOperations, "handle" | "bound"> {
  session: ForestSessionOwner; dialog: Dialog; getWindow(): WorkspaceOwner | undefined; profile: string; packaged: boolean;
  beforeSwitch?(): Promise<boolean> | boolean; appRoot: string;
}

export function registerForestSessionHandlers({ handle, bound, session, dialog, getWindow, profile, packaged, beforeSwitch = () => true, appRoot }: SessionDependencies) {
  let opening = false;
  handle("choose", async () => {
    if (opening) return null;
    opening = true;
    try {
      const owner = getWindow();
      const options: OpenDialogOptions = { title: "Open forest", properties: ["openDirectory"] };
      const choice = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
      if (choice.canceled || !choice.filePaths.length || !await beforeSwitch()) return null;
      return await session.open(choice.filePaths[0]);
    } finally { opening = false; }
  });
  handle("recent", async () => {
    const folder = await session.lastFolder();
    return folder ? path.basename(folder) || folder : null;
  });
  handle("restore", async () => await beforeSwitch() ? session.restore() : null);
  handle("example", async (example?: "reading-research") => {
    if (opening) return null;
    opening = true;
    try {
      if (!await beforeSwitch()) return null;
      const exampleLocation = workspaceLocations.examples[example ?? "forest-ecology"];
      const root = await resolveExampleFolder(profile, exampleLocation);
      const result = await session.open(root, { prepare: folder => seedExample(folder, { appRoot, packaged, location: exampleLocation }) });
      const guide = result.forest.resources.find(resource => resource.relativePath === exampleLocation.guide && !resource.deleted);
      if (guide && result.availableResourceIds.includes(guide.resourceId)) {
        result.availableResourceIds = [guide.resourceId, ...result.availableResourceIds.filter(id => id !== guide.resourceId)];
      }
      return result;
    } finally { opening = false; }
  });
  bound("refresh", session.describe);
  bound("conversation-progress", async current => ({ sessionId: current.sessionId, chats: await current.store.chatSummaries() }));
}
