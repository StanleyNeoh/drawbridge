import { SourceTextModule } from "node:vm";

for (const filename of process.argv.slice(2)) {
  const source = await Bun.file(filename).text();
  try {
    if (filename.endsWith(".cjs")) {
      // Compile the CommonJS wrapper without invoking it.
      new Function("exports", "require", "module", "__filename", "__dirname", source.replace(/^#!/, "//"));
    } else {
      const module = new SourceTextModule(source, { identifier: filename });
      // Bun parses the module when its imports are first inspected.
      void module.dependencySpecifiers;
    }
  } catch (error) {
    console.error(filename, error);
    process.exitCode = 1;
  }
}
