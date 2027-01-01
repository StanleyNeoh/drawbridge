import * as git from "isomorphic-git";
import { manifestPath, parseManifestCopy } from "../../shared/forest-format";
import { type GitWorkspace } from "./filesystem";
import { author, checkout, committedManifest, currentBranch, requireClean, resolve, short, treeFiles } from "./repository";
import { fastForward } from "./sync";

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Merge independent additions to a list without guessing at the ordering of
// a move or combining two edits to the same Node. Report those as conflicts.
function additions(base: unknown, ours: unknown, theirs: unknown) {
  if (!Array.isArray(base) || !Array.isArray(ours) || !Array.isArray(theirs)) return;
  if (!equal(base, ours.slice(0, base.length)) || !equal(base, theirs.slice(0, base.length))) return;
  const combined = [...ours];
  const key = (row: Record<string, unknown>) => row.resourceId ?? row.id ?? row.relativePath;
  for (const row of theirs.slice(base.length)) {
    if (!row || typeof key(row) !== "string") return;
    const match = combined.find(item => key(item) === key(row));
    if (!match) combined.push(row);
    else if (!equal(row, match)) return;
  }
  return combined;
}

async function mergeManifest(repo: GitWorkspace, base: string, ours: string, theirs: string) {
  const [original, local, remote] = await Promise.all([base, ours, theirs].map(async oid => {
    const { blob } = await git.readBlob({ ...repo, oid });
    return parseManifestCopy(new TextDecoder("utf8", { fatal: true }).decode(blob));
  }));
  if (!original || !local || !remote || original.id !== local.id || original.id !== remote.id) return;
  const result = { ...local };
  for (const key of new Set([...Object.keys(original), ...Object.keys(local), ...Object.keys(remote)])) {
    if (equal(remote[key], original[key]) || equal(local[key], remote[key])) continue;
    if (equal(local[key], original[key])) result[key] = remote[key];
    else {
      if (!["resources", "trees", "children"].includes(key)) return;
      const merged = additions(original[key] ?? [], local[key], remote[key]);
      if (!merged) return;
      result[key] = merged;
    }
  }
  return git.writeBlob({ ...repo, blob: new TextEncoder().encode(JSON.stringify(result, null, 2) + "\n") });
}

async function writeTree(repo: GitWorkspace, files: Map<string, string>) {
  const directories = new Map<string, git.TreeEntry[]>([["", []]]);
  function add(path: string, oid: string, folder: boolean) {
    const parts = path.split("/");
    const leaf = parts.pop()!;
    const dir = parts.join("/");
    directories.get(dir)!.push({ path: leaf, oid, type: folder ? "tree" : "blob", mode: folder ? "040000" : "100644" });
  }
  for (const [path, oid] of files) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (files.has(parent)) throw new Error("File and folder conflict: " + parent);
      if (!directories.has(parent)) directories.set(parent, []);
    }
    add(path, oid, false);
  }
  for (const [dir, tree] of [...directories].reverse()) {
    if (dir) add(dir, await git.writeTree({ ...repo, tree }), true);
  }
  return git.writeTree({ ...repo, tree: directories.get("")! });
}

// Resolve at whole-file granularity. Text conflict markers would invalidate
// JSON records and decoding a binary file as text could corrupt it.
export async function merge(repo: GitWorkspace, ref: string, oid: string, options: {
  preference?: "ours" | "theirs"; allowUnrelated?: boolean;
} = {}) {
  const { preference, allowUnrelated } = options;
  await requireClean(repo);
  const head = await resolve(repo);
  if (!head || head === oid) return fastForward(repo, oid);
  const bases = await git.findMergeBase({ ...repo, oids: [head, oid] });
  if (bases.length > 1) throw new Error("This merge needs a single common ancestor.");
  if (!bases.length && !allowUnrelated) {
    throw new Error("These histories are unrelated. Inspect git log " + ref +
      " first. To join independent histories, use git merge --allow-unrelated-histories " + ref + ".");
  }
  if (bases[0] === head || bases[0] === oid) return fastForward(repo, oid);
  const [base, ours, theirs] = await Promise.all([
    bases.length ? treeFiles(repo, bases[0]) : new Map<string, string>(), treeFiles(repo, head), treeFiles(repo, oid),
  ]);
  if (ours.has(manifestPath) && theirs.has(manifestPath)) {
    const a = await committedManifest(repo, ours);
    const b = await committedManifest(repo, theirs);
    if (a?.id !== b?.id) throw new Error("These commits belong to different Forests. Clone them separately.");
  }
  const merged = new Map(ours);
  const conflicts: string[] = [];
  for (const name of new Set([...base.keys(), ...ours.keys(), ...theirs.keys()])) {
    const old = base.get(name), left = ours.get(name), right = theirs.get(name);
    if (left === right || old === right) continue;
    let next = right;
    if (left !== old) {
      const combined = name === manifestPath && old && left && right ? await mergeManifest(repo, old, left, right) : undefined;
      if (combined) next = combined;
      else {
        conflicts.push(name);
        if (preference !== "theirs") continue;
      }
    }
    if (next) merged.set(name, next);
    else merged.delete(name);
  }
  if (conflicts.length && !preference) {
    const command = allowUnrelated ? "git merge --allow-unrelated-histories" : "git merge";
    throw new Error("Both branches changed these files. The Forest is unchanged.\n" + conflicts.join("\n") +
      "\nInspect with git show " + ref + ":path. To choose one side for every conflicting file, run " + command +
      " -X ours " + ref + " or " + command + " -X theirs " + ref + ".");
  }
  const branch = await currentBranch(repo);
  const identity = { ...await author(repo), timestamp: Math.floor(Date.now() / 1000) };
  const tree = await writeTree(repo, merged);
  const commit = await git.writeCommit({ ...repo, commit: {
    tree, parent: [head, oid], author: identity, committer: identity, message: "Merge " + ref + " into " + branch,
  } });
  await checkout(repo, branch, commit);
  return "Merged " + ref + " into " + branch + " at " + short(commit) + "." +
    (conflicts.length ? "\nUsed " + preference + " for:\n" + conflicts.join("\n") : "");
}
