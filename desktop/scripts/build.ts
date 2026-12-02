import path from "node:path";

const desktop = path.resolve(import.meta.dir, "..");
const dist = path.join(desktop, "dist");

const result = await Bun.build({
  entrypoints: [path.join(desktop, "src/renderer/main.ts")],
  outdir: dist,
  target: "browser",
  format: "esm",
  naming: { entry: "[name].[ext]", asset: "[name]-[hash].[ext]" },
});

if (!result.success) {
  throw new AggregateError(result.logs, "Could not build the Drawbridge renderer");
}

await Bun.write(
  path.join(dist, "index.html"),
  Bun.file(path.join(desktop, "src/renderer/index.html")),
);
