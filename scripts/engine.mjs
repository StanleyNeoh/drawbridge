import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const engine = join(root, "packages/engine");
const require = createRequire(join(engine, "package.json"));
const source = join(engine, "src");
const platform = join(source, "platform");
const out = resolve("public/runtime");

async function sample(directory, prefix = "", files = Object.create(null)) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) await sample(path, prefix + item.name + "/", files);
    else if (item.isFile()) files[prefix + item.name] = await readFile(path);
  }
  return files;
}

// Renderer regression fixtures must use the same web platform bindings as
// the shipped Workbench. Keep their bundles out of the public assets.
export async function bundleEntry(entry, outdir, entryNames = "[name]") {
  const aliases = {
    "node:fs": "files", "node:fs/promises": "files", "node:crypto": "crypto",
    "node:buffer": "builtins", "node:util": "builtins", "node:timers/promises": "builtins",
    "node:url": "url", "@napi-rs/canvas": "canvas",
  };
  return build({
    external: ["/runtime/*"],
    absWorkingDir: engine,
    entryPoints: { main: join(engine, entry) }, entryNames, metafile: true,
    // Keep deferred imports in the entry. An open tab must still be able to
    // open a Forest, PDF or Provider traffic after a new deployment.
    outdir, format: "esm", platform: "browser", bundle: true, splitting: false,
    target: ["es2022", "safari17"], jsx: "automatic", charset: "utf8",
    minify: !process.env.DRAWBRIDGE_UNMINIFIED,
    sourcemap: process.env.DRAWBRIDGE_UNMINIFIED ? "linked" : false,
    define: { "process.env.NODE_ENV": '"production"' },
    inject: [join(platform, "globals.ts")],
    loader: { ".md": "text", ".html": "text", ".svg": "file", ".woff2": "file", ".ttf": "file", ".png": "file" },
    alias: {
      ...Object.fromEntries(Object.entries(aliases).map(([name, target]) => [name, join(platform, target + ".ts")])),
      "node:path": require.resolve("path-browserify"),
    },
    plugins: [{
      name: "forest-platform",
      setup(build) {
        build.onResolve({ filter: /^\.\/forest-lock$/ }, () => ({ path: join(platform, "forest-lock.ts") }));
      },
    }],
  });
}

export async function bundleEngine() {
  await mkdir(out, { recursive: true });
  // Both shells embed the content-addressed entry and stylesheet in the HTML.
  const { metafile } = await bundleEntry("src/boot.ts", out, "workbench-[hash]");
  const [entry, info] = Object.entries(metafile.outputs).find(([, file]) => file.entryPoint && file.cssBundle);
  const css = basename(info.cssBundle);
  await writeFile(join(out, "entry.json"), JSON.stringify({ script: basename(entry), css }));
  execFileSync(process.execPath, [join(root, "node_modules/@tailwindcss/cli/dist/index.mjs"), "--input",
    join(source, "renderer/components/assistant-ui/theme.css"), "--output", join(out, "assistant-ui.css"), "--minify"],
    { cwd: engine, stdio: "inherit" });
  const math = dirname(require.resolve("katex"));
  await cp(join(math, "katex.min.css"), join(out, "katex.min.css"));
  await cp(join(math, "fonts"), join(out, "fonts"), { recursive: true });
  await cp(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"), join(out, "fonts/geist.woff2"));
  const popout = await readFile(join(source, "renderer/popout.html"), "utf8");
  await writeFile(join(out, "popout.html"), popout.replace("./workbench.css", "./" + css));
  const locations = JSON.parse(await readFile(join(engine, "configs/workspace-locations.json"), "utf8"));
  for (const [name, location] of Object.entries(locations.examples)) {
    const tree = await sample(join(engine, location.source));
    await writeFile(join(out, name + ".zip"), zipSync(tree, { level: 0 }));
  }
}
