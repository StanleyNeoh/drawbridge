import fs from "node:fs/promises";
import path from "node:path";

interface Location { source: string; destination: string; legacy?: boolean }

async function exists(folder: string) {
  try {
    await fs.access(folder);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function resolveExampleFolder(profile: string, location: Location) {
  if (!/^examples\/[a-zA-Z0-9_-]+(?: [a-zA-Z0-9_-]+)*$/.test(location.destination)) throw new Error("Invalid example Forest location configuration");
  const current = path.join(profile, location.destination);
  if (!location.legacy || await exists(current)) return current;
  const legacy = path.join(profile, "Example forest");
  return await exists(legacy) ? legacy : current;
}

export async function seedExample(root: string, { appRoot, packaged, location }: { appRoot: string; packaged: boolean; location: Location }) {
  await fs.mkdir(root, { recursive: true });
  const seed = path.resolve(appRoot, packaged ? location.destination : location.source);
  if (!location.legacy) {
    // The portable sample is a single, linked Forest. Never merge its IDs or
    // resurrect removed files in a folder that someone has already worked in.
    if ((await fs.readdir(root)).length === 0) {
      for (const name of await fs.readdir(seed)) {
        await fs.cp(path.join(seed, name), path.join(root, name), { recursive: true, force: false, errorOnExist: true });
      }
    }
    return;
  }
  for (const filename of await fs.readdir(seed)) {
    try {
      await fs.copyFile(path.join(seed, filename), path.join(root, filename), fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
