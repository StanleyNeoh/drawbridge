import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const maxBytes = 128 * 1024;
const writes = new Map<string, Promise<void>>();

export async function loadLayout(file: string): Promise<unknown> {
  await writes.get(file)?.catch(() => {});
  let handle;
  try { handle = await open(file, "r"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    if ((await handle.stat()).size > maxBytes) throw new Error("Invalid layout size");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}

export function saveLayout(file: string, layout: object) {
  const contents = JSON.stringify(layout);
  if (Buffer.byteLength(contents) > maxBytes) throw new Error("Layout exceeds size limit");
  const pending = (writes.get(file)?.catch(() => {}) ?? Promise.resolve()).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    const staging = file + ".tmp";
    try {
      await writeFile(staging, contents, "utf8");
      await rename(staging, file);
    } catch (error) {
      await rm(staging, { force: true }).catch(() => {});
      throw error;
    }
  }).finally(() => { if (writes.get(file) === pending) writes.delete(file); });
  writes.set(file, pending);
  return pending;
}
