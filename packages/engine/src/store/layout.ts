import { ForestFiles, missing } from "./files";

export const chatDirectory = ".meta/conversation";
export const chatIndexFilename = "index.json";
const legacyAnchorDirectory = ".meta/anchors";
const anchorBackupDirectory = ".meta/anchors-v1-backup";

export async function archiveStandaloneAnchors(files: ForestFiles) {
  let entries;
  try { entries = await files.entries(legacyAnchorDirectory); }
  catch (error) { if (missing(error)) return; throw error; }
  if (!entries.some(entry => entry.isFile() && entry.name.endsWith(".json"))) return;
  await files.directory(anchorBackupDirectory);
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    await files.move(`${legacyAnchorDirectory}/${entry.name}`, `${anchorBackupDirectory}/${entry.name}`);
  }
}

export async function prepareChatDirectory(files: ForestFiles) {
  const legacyDirectories: string[] = [];
  for (const directory of [".meta/chat", ".chats"]) {
    try {
      if ((await files.entries(directory)).length) legacyDirectories.push(directory);
    } catch (error) { if (!missing(error)) throw error; }
  }
  if (!legacyDirectories.length) {
    await files.directory(chatDirectory);
    return;
  }

  if (legacyDirectories.length === 1) {
    try {
      await files.stat(chatDirectory);
    } catch (error) {
      if (!missing(error)) throw error;
      // Move the entire directory so reopening after interruption uses one layout.
      await files.move(legacyDirectories[0], chatDirectory);
      return;
    }
  }
  throw new Error("Multiple Conversation directories exist. Resolve the duplicate directories before opening the Forest.");
}
