import { cp, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

if (process.platform !== "win32") throw new Error("Build the Windows review package on Windows.");
const desktop = path.resolve(import.meta.dir, "..");
const release = path.join(desktop, "release");
await mkdir(release, { recursive: true });
const destination = await mkdtemp(path.join(release, "Drawbridge-"));
const runtime: string = createRequire(import.meta.url)("electron");
await cp(path.dirname(runtime), destination, {
  recursive: true,
  filter: source => !source.toLowerCase().endsWith(".log"),
});
await rename(path.join(destination, path.basename(runtime)), path.join(destination, "Drawbridge.exe"));
const resources = path.join(destination, "resources");
await rm(path.join(resources, "default_app.asar"), { force: true });
const app = path.join(resources, "app");
for (const relative of ["dist", "host-dist/forest-services.cjs", "host-dist/Returning to a source.pdf", "src/host", "package.json"]) {
  await cp(path.join(desktop, relative), path.join(app, relative), { recursive: true });
}
for (const relative of ["pdfjs-dist/package.json", "pdfjs-dist/standard_fonts", "pdfjs-dist/legacy/build/pdf.mjs",
  "pdfjs-dist/legacy/build/pdf.worker.mjs", "@napi-rs/canvas", "@napi-rs/canvas-win32-x64-msvc"]) {
  await cp(path.join(desktop, "node_modules", relative), path.join(app, "node_modules", relative), { recursive: true });
}
console.log(path.join(destination, "Drawbridge.exe"));
const manifest = await Bun.file(path.join(desktop, "package.json")).json();
const queue = Object.keys(manifest.dependencies);
const notices = new Map<string, string>();
while (queue.length) {
  const name = queue.pop()!;
  if (notices.has(name)) continue;
  const directory = path.join(desktop, "node_modules", name);
  const metadata = Bun.file(path.join(directory, "package.json"));
  if (!await metadata.exists()) continue;
  const item = await metadata.json();
  notices.set(name, name + " " + item.version + " — " + (item.license || "See package license"));
  queue.push(...Object.keys(item.dependencies ?? {}), ...Object.keys(item.optionalDependencies ?? {}));
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isFile() && /^(licen[cs]e|notice|copying)(\.|$)/i.test(entry.name)) {
      await cp(path.join(directory, entry.name), path.join(resources, "licenses", name, entry.name));
    }
  }
}
await writeFile(path.join(resources, "licenses", "packages.txt"), [...notices.values()].sort().join("\n"));
await cp(path.join(desktop, "README.md"), path.join(destination, "Getting started.md"));
if (process.argv.includes("--zip")) {
  const archive = destination + ".zip";
  const pack = Bun.spawn(["tar.exe", "-a", "-cf", archive, "-C", destination, "."], { stderr: "inherit" });
  if (await pack.exited !== 0) throw new Error("Could not archive the review build.");
  console.log(archive);
}
