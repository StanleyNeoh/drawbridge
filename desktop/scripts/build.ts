import path from "node:path";
import { cp } from "node:fs/promises";

const desktop = path.resolve(import.meta.dir, "..");
const dist = path.join(desktop, "dist");

const host = await Bun.build({
  entrypoints: [path.join(desktop, "src/host/forest-services.ts")],
  outdir: path.join(desktop, "host-dist"),
  target: "node",
  external: ["pdfjs-dist/*"],
  format: "cjs",
  naming: "[name].cjs",
});
if (!host.success) throw new AggregateError(host.logs, "Could not build forest services");
const examplePaper = "Returning to a source.pdf";
await Bun.write(path.join(desktop, "host-dist", examplePaper),
  Bun.file(path.join(desktop, "assets", examplePaper)));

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

const mathAssets = path.join(desktop, "node_modules/katex/dist");
await cp(path.join(mathAssets, "katex.min.css"), path.join(dist, "katex.min.css"));
await cp(path.join(mathAssets, "fonts"), path.join(dist, "fonts"), {recursive: true});

await Bun.write(
  path.join(dist, "index.html"),
  Bun.file(path.join(desktop, "src/renderer/index.html")),
);
