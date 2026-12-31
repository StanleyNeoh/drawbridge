import fs from "node:fs/promises";
import path from "node:path";

interface Location { destination: string }

export function resolveExampleFolder(profile: string, location: Location) {
  if (!/^examples\/[a-zA-Z0-9_-]+(?: [a-zA-Z0-9_-]+)*$/.test(location.destination)) throw new Error("Invalid example Forest location configuration");
  return path.join(profile, location.destination);
}

export async function seedExample(root: string, appRoot: string, location: Location) {
  await fs.mkdir(root, { recursive: true });
  const seed = path.resolve(appRoot, location.destination);
  // Never merge sample identities or resurrect deleted files in a populated Forest.
  if ((await fs.readdir(root)).length) return;
  for (const name of await fs.readdir(seed)) {
    await fs.cp(path.join(seed, name), path.join(root, name), { recursive: true, force: false, errorOnExist: true });
  }
}
