import { ForestFiles, missing } from "./files";

export const chatDirectory = ".meta/chat";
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
  const legacyDirectory = ".chats";
  let legacy: Awaited<ReturnType<ForestFiles["entries"]>> | undefined;
  try { legacy = await files.entries(legacyDirectory); }
  catch (error) { if (!missing(error)) throw error; }
  if (!legacy?.length) {
    await files.directory(chatDirectory);
    return;
  }

  try {
    await files.stat(chatDirectory);
  } catch (error) {
    if (!missing(error)) throw error;
    // Rename the entire directory so an interrupted open never leaves one
    // conversation split across the legacy and active layouts.
    await files.move(legacyDirectory, chatDirectory);
    return;
  }
  throw new Error("Both legacy and current chat directories contain forest data. Resolve the duplicate chat directories before opening.");
}
