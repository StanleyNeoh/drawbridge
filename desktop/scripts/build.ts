import path from "node:path";
import { cp, mkdir } from "node:fs/promises";

const desktop = path.resolve(import.meta.dir, "..");

export async function buildDesktop(output = desktop) {
  const hostDist = path.join(output, "host-dist");
  const host = await Bun.build({
    entrypoints: [path.join(desktop, "src/host/forest-services.ts")],
    outdir: hostDist,
    target: "node",
    external: ["pdfjs-dist/*", "@napi-rs/canvas"],
    format: "cjs",
    naming: "[name].cjs",
  });
  if (!host.success) throw new AggregateError(host.logs, "Could not build forest services");
  const exampleForest = path.join(hostDist, "example-forest");
  await mkdir(exampleForest, { recursive: true });
  const examplePapers = [
    ["Returning to a source.pdf", "Returning to a source.pdf"],
    ["NIPS-2017-attention-is-all-you-need-Paper.pdf", "Attention Is All You Need.pdf"],
  ] as const;
  await Promise.all(examplePapers.map(([asset, filename]) =>
    cp(path.join(desktop, "assets", asset), path.join(exampleForest, filename))));

  const dist = path.join(output, "dist");
  const result = await Bun.build({
    entrypoints: [path.join(desktop, "src/renderer/main.ts")],
    outdir: dist,
    target: "browser",
    format: "esm",
    define: { "process.env.NODE_ENV": '"production"' },
    naming: { entry: "[name].[ext]", asset: "[name]-[hash].[ext]" },
  });
  if (!result.success) throw new AggregateError(result.logs, "Could not build the Drawbridge renderer");

  const tailwind = path.join(desktop, "node_modules/@tailwindcss/cli/dist/index.mjs");
  const theme = path.join(desktop, "src/renderer/components/assistant-ui/theme.css");
  const styles = Bun.spawn([process.execPath, tailwind, "--input", theme, "--output", path.join(dist, "assistant-ui.css"), "--minify"], {
    cwd: desktop, stdout: "inherit", stderr: "inherit",
  });
  if (await styles.exited !== 0) throw new Error("Could not build the assistant-ui stylesheet");

  const mathAssets = path.join(desktop, "node_modules/katex/dist");
  await cp(path.join(mathAssets, "katex.min.css"), path.join(dist, "katex.min.css"));
  await cp(path.join(mathAssets, "fonts"), path.join(dist, "fonts"), { recursive: true });
  await cp(path.join(desktop, "src/renderer/index.html"), path.join(dist, "index.html"));
  await cp(path.join(desktop, "src/renderer/popout.html"), path.join(dist, "popout.html"));
}

if (import.meta.main) await buildDesktop();
