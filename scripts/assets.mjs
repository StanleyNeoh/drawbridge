import { bundleEngine } from "./engine.mjs";
import { existsSync, realpathSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Both entry points ship the same assets. Keep PDF workers and fonts local
// even for a native build with no network connection.
const workbench = fileURLToPath(new URL("../packages/workbench/", import.meta.url));
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(join(root, "packages/engine/package.json"));
const pdf = dirname(require.resolve("pdfjs-dist/package.json"));
const out = resolve("public/runtime");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(join(workbench, "assets"), out, { recursive: true });
// A module worker needs a JavaScript MIME type. Static hosts including the
// production Nginx image can serve .mjs as application/octet-stream.
const { version } = JSON.parse(await readFile(join(pdf, "package.json"), "utf8"));
await cp(join(pdf, "build/pdf.worker.min.mjs"), join(out, `pdf.worker-${version}.js`));
await cp(join(pdf, "standard_fonts"), join(out, "standard_fonts"), { recursive: true });
await cp(join(root, "LICENSE"), join(out, "Drawbridge-LICENSE.txt"));

// Follow production dependencies from each workspace. The installed tree
// accounts for nested versions and platform-specific optional packages.
const packages = new Map();
async function collect(directory) {
  if (packages.has(directory)) return;
  const manifest = join(directory, "package.json");
  const info = JSON.parse(await readFile(manifest, "utf8"));
  packages.set(directory, info);
  const from = createRequire(manifest);
  for (const name of Object.keys({ ...info.dependencies, ...info.optionalDependencies, ...info.peerDependencies })) {
    const modules = from.resolve.paths(name + "/package.json")?.find(path =>
      path.startsWith(root) && existsSync(join(path, name, "package.json")));
    if (modules) await collect(realpathSync(join(modules, name)));
    else if (!info.optionalDependencies?.[name] && !info.peerDependenciesMeta?.[name]?.optional) {
      throw new Error("Missing dependency " + name + " of " + info.name);
    }
  }
}
const workspaces = new Bun.Glob("{apps,packages}/*/package.json");
for await (const manifest of workspaces.scan(root)) await collect(dirname(join(root, manifest)));
const notices = [];
for (const [directory, info] of packages) {
  if (!directory.includes("node_modules")) continue;
  const files = await readdir(directory, { withFileTypes: true });
  const title = info.name + " " + info.version;
  const lines = [title, info.license];
  for (const file of files) {
    if (file.isFile() && /^(licen[cs]e|notice)([.-]|$)/i.test(file.name)) {
      lines.push((await readFile(join(directory, file.name), "utf8")).trim());
    }
  }
  notices.push(lines.filter(Boolean).join("\n\n"));
}
await writeFile(join(out, "third-party-notices.txt"), notices.sort().join("\n\n--------\n\n") + "\n");
await bundleEngine();
