import * as git from "isomorphic-git";
import { createTwoFilesPatch } from "diff";
import { manifestPath, parseManifestCopy } from "../../shared/forest-format";
import { inspectStorageManifest } from "../../store/resource-metadata";
import { archiveLimit, checkForestFormat, entryLimit } from "../archives";
import { checkName, checkSize, checkTracked, type GitWorkspace, privatePath } from "./filesystem";

export const short = (oid: string) => oid.slice(0, 9);
export const title = (message: string) => message.split("\n")[0];

export function branchName(value: string) {
  if (typeof value !== "string" || !/^[\w][\w./-]{0,199}$/.test(value) || value === "HEAD" || value.includes("..") ||
      value.split("/").some(p => !p || p.startsWith(".") || p.endsWith(".") || p.endsWith(".lock"))) {
    throw new Error("Choose a valid branch name.");
  }
  return value;
}

export function remoteName(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][\w-]{0,62}$/.test(value)) throw new Error("Choose a simple remote name such as origin.");
  return value;
}

export async function currentBranch(repo: GitWorkspace) {
  const branch = await git.currentBranch(repo);
  if (!branch) throw new Error("Open a local branch before using the Forest terminal.");
  return branchName(branch);
}

export async function resolve(repo: GitWorkspace, ref = "HEAD") {
  try { return await git.resolveRef({ ...repo, ref }); }
  catch (e) {
    if (e instanceof git.Errors.NotFoundError) return undefined;
    throw e;
  }
}

export async function configure(repo: GitWorkspace, key: string, value: string) {
  await git.setConfig({ ...repo, path: key, value });
}

export async function initialize(repo: GitWorkspace, branch = "main") {
  if (repo.files.has(".git/HEAD")) throw new Error("This Forest already has a Git repository.");
  if (repo.files.has(".git")) throw new Error("An incomplete .git directory already exists.");
  await git.init({ ...repo, defaultBranch: branchName(branch) });
  await configure(repo, "core.filemode", "false");
  await configure(repo, "core.autocrlf", "false");
  await configure(repo, "user.name", "Drawbridge");
  await configure(repo, "user.email", "local@drawbridge.invalid");
  // Keep local records out of commits made with other Git clients too.
  await repo.fs.promises.writeFile(repo.gitdir + "/info/exclude", [
    "/.meta/provider-traffic/", "/.meta/file-backups/", "/.meta/*.bak", "/.meta/**/*.bak",
    "/.meta/**/*.tmp", "/.meta/**/*.pending.json", "/.meta/links.json", "/.meta/*/index.json",
    ".drawbridge-*.tmp", ".env", ".env.*", ".ssh/", ".gnupg/", ".netrc", ".git-credentials", ".npmrc", "",
  ].join("\n"));
}

export const contains = (base: string, path: string) => !base || path === base || path.startsWith(base + "/");

export async function changes(repo: GitWorkspace) {
  const rows = await git.statusMatrix({ ...repo, refresh: false });
  return rows.filter(([file, head, work, index]) => !privatePath(file) && (head !== index || work !== index));
}

export async function upstream(repo: GitWorkspace, branch: string) {
  const remote = await git.getConfig({ ...repo, path: "branch." + branch + ".remote" });
  const merge = await git.getConfig({ ...repo, path: "branch." + branch + ".merge" });
  if (!remote || !merge?.startsWith("refs/heads/")) return;
  return { remote: remoteName(remote), branch: branchName(merge.slice("refs/heads/".length)) };
}

async function trackingStatus(repo: GitWorkspace, branch: string, head: string | undefined) {
  const target = await upstream(repo, branch);
  if (!target || !head) return [];
  const ref = target.remote + "/" + target.branch;
  const tip = await resolve(repo, "refs/remotes/" + ref);
  if (!tip) return ["No local tracking ref for " + ref + ". Fetch to check its status."];
  if (head === tip) return ["Up to date with " + ref + "."];
  if (await git.isDescendent({ ...repo, oid: head, ancestor: tip })) return ["Ahead of " + ref + "."];
  if (await git.isDescendent({ ...repo, oid: tip, ancestor: head })) return ["Behind " + ref + "."];
  return ["Diverged from " + ref + "."];
}

export async function status(repo: GitWorkspace, compact: boolean) {
  const rows = await changes(repo);
  const lines = rows.map(([name, head, work, index]) => {
    if (!head && !index) return "?? " + name;
    const staged = head === index ? " " : !index ? "D" : !head ? "A" : "M";
    const working = work === index ? " " : !work ? "D" : !index ? "?" : "M";
    return staged + working + " " + name;
  });
  if (compact) return lines.join("\n");
  const branch = await currentBranch(repo);
  const head = await resolve(repo);
  return ["On branch " + branch + (head ? " · " + short(head) : " · No commits yet"),
    ...await trackingStatus(repo, branch, head),
    ...(lines.length ? ["Staged  /  working tree", ...lines] : ["Working tree clean"])].join("\n");
}

export async function stage(repo: GitWorkspace, paths: string[], unstage = false) {
  const selected = (await changes(repo)).filter(([path]) => paths.some(base => contains(base, path)));
  for (const base of paths) {
    if (base && !repo.files.has(base) && !selected.some(([name]) => contains(base, name))) {
      throw new Error("Path not found: " + base);
    }
  }
  for (const [path] of selected) checkTracked(path);
  const add: string[] = [];
  let count = 0;
  for (const [filepath, head, work, index] of selected) {
    if (unstage ? head === index : work === index) continue;
    if (unstage && head) await git.resetIndex({ ...repo, filepath });
    else if (unstage || !work) await git.remove({ ...repo, filepath });
    else add.push(filepath);
    count++;
  }
  if (add.length) await git.add({ ...repo, filepath: add });
  return count + (count === 1 ? " path " : " paths ") + (unstage ? "unstaged." : "staged.");
}

export async function author(repo: GitWorkspace) {
  return { name: await git.getConfig({ ...repo, path: "user.name" }) || "Drawbridge",
    email: await git.getConfig({ ...repo, path: "user.email" }) || "local@drawbridge.invalid", timezoneOffset: 0 };
}

export async function commit(repo: GitWorkspace, message: string) {
  if (!message.trim()) throw new Error('Give this commit a message with git commit -m "Describe your changes".');
  const files = await git.listFiles(repo);
  for (const path of files) checkTracked(path);
  const selected = (await changes(repo)).filter(([, head, , index]) => head !== index);
  if (!selected.length) throw new Error("Nothing staged. Use git add <path> or git add . first.");
  const identity = await author(repo);
  const oid = await git.commit({ ...repo, message: message.trim(), author: identity, committer: identity, disallowEmpty: true });
  return "[" + await currentBranch(repo) + " " + short(oid) + "] " + title(message) + "\n" +
    selected.length + (selected.length === 1 ? " file changed" : " files changed");
}

export async function log(repo: GitWorkspace, count: number, oneline: boolean, ref = "HEAD") {
  if (!await resolve(repo, ref)) return "No commits yet.";
  const entries = await git.log({ ...repo, ref, depth: count });
  return entries.map(({ commit: c, oid }) => oneline ? short(oid) + " " + title(c.message) :
    "commit " + oid + "\nAuthor: " + c.author.name + " <" + c.author.email + ">\nDate:   " +
    new Date(c.author.timestamp * 1000).toISOString() + "\n\n    " + c.message.trim().replaceAll("\n", "\n    ")).join(oneline ? "\n" : "\n\n");
}

// Compare two committed trees, the index or the working copy. Delay reading
// blobs until the selected paths are known, including for --name-only.
type Difference = [path: string, left?: string, right?: string | Blob];

export async function diff(repo: GitWorkspace, staged: boolean, paths: string[], options: {
  from?: string; to?: string; namesOnly?: boolean;
} = {}) {
  const { from, to, namesOnly } = options;
  const include = (name: string) => !privatePath(name) && (!paths.length || paths.some(p => contains(p, name)));
  const entries: Difference[] = [];
  if (to) {
    const before = from ? await treeFiles(repo, from) : new Map<string, string>();
    const after = await treeFiles(repo, to);
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      if (include(path) && before.get(path) !== after.get(path)) entries.push([path, before.get(path), after.get(path)]);
    }
  } else {
    const rows = await git.statusMatrix({ ...repo, ref: from ?? "HEAD", refresh: false });
    const selected = rows.filter(([name, head, work, index]) => include(name) &&
      (staged ? head !== index : from ? head !== work && (head || index) : work !== index && index));
    if (!selected.length) return "No differences.";
    const index = new Map<string, string>();
    if (!from || staged) await git.walk({ ...repo, trees: [git.STAGE()], map: async (path, [entry]) => {
      if (entry && await entry.type() === "blob") index.set(path, await entry.oid());
    } });
    const head = from ?? (staged && await resolve(repo));
    const left = head ? await treeFiles(repo, head) : index;
    for (const [name] of selected) entries.push([name, head || !staged ? left.get(name) : undefined,
      staged ? index.get(name) : repo.files.get(name)]);
  }
  if (!entries.length) return "No differences.";
  if (namesOnly) return entries.map(([path]) => path).sort().join("\n");

  async function text(value: Difference[2]) {
    if (value === undefined) return "";
    if (typeof value !== "string" && value.size > 256 * 1024) return;
    const data = typeof value === "string" ? (await git.readBlob({ ...repo, oid: value })).blob : new Uint8Array(await value.arrayBuffer());
    if (data.byteLength > 256 * 1024 || data.includes(0)) return;
    try { return new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { return; }
  }
  const parts: string[] = [];
  let total = 0;
  for (const [name, left, right] of entries) {
    if (total > 48000) { parts.push("Diff truncated. Specify one file to see its changes."); break; }
    const a = await text(left), b = await text(right);
    const part = a === undefined || b === undefined ? "Binary or large file changed: " + name :
      createTwoFilesPatch(left ? "a/" + name : "/dev/null", right ? "b/" + name : "/dev/null", a, b, "", "", { timeout: 400 });
    parts.push(part || "Diff too large: " + name);
    total += parts.at(-1)!.length;
  }
  return parts.join("\n");
}

// Inspect a tree before checkout. Never materialize symlinks, submodules, an
// embedded .git directory, conflicting filenames or device-only records.
export async function treeFiles(repo: GitWorkspace, oid: string) {
  const names = new Set<string>();
  const paths = new Map<string, string>();
  async function visit(id: string, parent: string) {
    const { tree } = await git.readTree({ ...repo, oid: id });
    for (const item of tree) {
      checkName(item.path);
      const path = checkTracked(parent + item.path);
      const key = path.normalize("NFC").toLowerCase();
      if (names.has(key)) throw new Error("Duplicate Git path: " + path);
      names.add(key);
      if (names.size > entryLimit) throw new Error("Too many entries in this Git tree.");
      if (item.type === "tree") await visit(item.oid, path + "/");
      else if (item.type === "blob" && item.mode === "100644") paths.set(path, item.oid);
      else throw new Error("A Forest can contain only ordinary, non-executable files: " + path);
    }
  }
  await visit(oid, "");
  return paths;
}

export async function committedManifest(repo: GitWorkspace, files: Map<string, string>) {
  if (!files.has(manifestPath)) return;
  async function read(path: string) {
    const oid = files.get(path);
    if (!oid) throw new Error("Missing from the Git commit.");
    const { blob } = await git.readBlob({ ...repo, oid });
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(blob));
  }
  try { return await inspectStorageManifest(await read(manifestPath), read); }
  catch (error) {
    const reason = error instanceof Error ? error.message : "Check the Forest records.";
    throw new Error("Invalid Forest in Git. " + reason);
  }
}

export async function requireClean(repo: GitWorkspace) {
  if ((await changes(repo)).length) {
    throw new Error("This Forest has uncommitted changes. Commit them before switching branches or pulling.");
  }
}

export async function checkout(repo: GitWorkspace, branch: string, oid: string) {
  branchName(branch);
  await requireClean(repo);
  const next = await treeFiles(repo, oid);
  const old = await resolve(repo);
  const previous = old ? await treeFiles(repo, old) : new Map<string, string>();
  const files = repo.files;
  const manifest = files.get(manifestPath);
  if (manifest && !next.has(manifestPath)) throw new Error("Checkout would remove the Forest manifest.");
  const incoming = await committedManifest(repo, next);
  if (manifest && parseManifestCopy(await manifest.text())?.id !== incoming?.id) {
    throw new Error("This checkout belongs to a different Forest. Clone it separately.");
  }
  for (const path of previous.keys()) {
    if (next.has(path)) continue;
    files.delete(path);
    await git.remove({ ...repo, filepath: path });
  }
  let bytes = 0;
  for (const [path, id] of next) {
    if (previous.get(path) === id) continue;
    if (files.has(path) && !previous.has(path)) throw new Error("Checkout would replace a local file or directory: " + path);
    const { blob } = await git.readBlob({ ...repo, oid: id });
    if ((bytes += blob.byteLength) > archiveLimit) throw new Error("Git checkout exceeds 512 MiB.");
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (files.get(folder)) throw new Error("A local file blocks checkout: " + folder);
      files.set(folder, undefined);
    }
    files.set(path, new Blob([new Uint8Array(blob)]));
    await git.updateIndex({ ...repo, filepath: path, add: true, oid: id, mode: 0o100644 });
  }
  checkSize(files);
  await checkForestFormat(files);
  await git.writeRef({ ...repo, ref: "refs/heads/" + branch, value: oid, force: true });
  await git.writeRef({ ...repo, ref: "HEAD", value: "refs/heads/" + branch, symbolic: true, force: true });
}
