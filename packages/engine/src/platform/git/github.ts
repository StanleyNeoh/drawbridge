import { Buffer } from "buffer";
import { entryLimit } from "../archives";
import * as git from "isomorphic-git";
import { checkName, checkSize, checkTracked, type GitWorkspace } from "./filesystem";
import { author, branchName, short } from "./repository";
import type { Connection } from "./transport";

// GitHub's REST API exposes Git objects directly. Unlike a contents-only
// sync, this keeps the commit graph (including merges), trees and binary blobs.
type Identity = { name: string; email: string; date: string };
type ObjectId = { sha: string };
type ApiCommit = {
  author: Identity; committer: Identity; message: string;
  tree: ObjectId; parents: ObjectId[];
  verification?: { signature: string | null; payload: string | null };
};
type ApiTree = { truncated: boolean; tree: (Omit<git.TreeEntry, "oid"> & ObjectId)[] };

function id(value: string) {
  if (!/^[a-f0-9]{40}$/.test(value)) throw new Error("Invalid GitHub object ID.");
  return value;
}

function fromApi({ name, email, date }: Identity) {
  const timestamp = Math.floor(Date.parse(date) / 1000);
  if (!Number.isFinite(timestamp) || /[<>\r\n\0]/.test(name + email)) throw new Error("Invalid GitHub author.");
  return { name, email, timestamp, timezoneOffset: 0 };
}

function toApi({ name, email, timestamp }: git.CommitObject["author"]) {
  return { name, email, date: new Date(timestamp * 1000).toISOString() };
}

async function exists(repo: GitWorkspace, oid: string, type: string) {
  try { return (await git.readObject({ ...repo, oid, format: "content" })).type === type; }
  catch (error) {
    if (error instanceof git.Errors.NotFoundError) return false;
    throw error;
  }
}

function verify(expected: string, result: string) {
  if (expected !== result) throw new Error("GitHub returned mismatched Git objects. No branch was updated.");
}

export async function github(repo: GitWorkspace, connection: Connection, slug: string) {
  const { api, progress, signal } = connection;
  // GitHub can omit the original timezone, signature or message terminator.
  // Keep a local correspondence for those commits so later pushes always use
  // the original remote parent. Never rewrite a published ref to local IDs.
  const path = ".git/drawbridge/github/" + slug.toLowerCase() + ".json";
  const cached = repo.files.get(path);
  const pairs: [string, string][] = cached ? JSON.parse(await cached.text()) : [];
  const local = new Map(pairs.map(([a, b]) => [id(a), id(b)]));
  const upstream = new Map(pairs.map(([a, b]) => [b, a]));
  function remember(remote: string, oid: string) {
    local.set(id(remote), id(oid));
    upstream.set(oid, remote);
    return oid;
  }
  function save() {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) repo.files.set(parts.slice(0, i).join("/"), undefined);
    repo.files.set(path, new Blob([JSON.stringify([...local])]));
  }
  async function tip(branch: string) {
    const ref = await api<{object: ObjectId} | undefined>("/git/ref/heads/" + branchName(branch), "GET", undefined, true);
    return ref && id(ref.object.sha);
  }
  async function downloadTree(oid: string, parent = "") {
    signal.throwIfAborted();
    if (await exists(repo, id(oid), "tree")) return;
    const data = await api<ApiTree>("/git/trees/" + oid);
    if (data.truncated || data.tree.length > entryLimit) throw new Error("This GitHub directory is too large.");
    const tree: git.TreeEntry[] = [];
    for (const { path, mode, sha, type } of data.tree) {
      checkName(path);
      checkTracked(parent + path);
      id(sha);
      if (type === "tree" && mode === "040000") await downloadTree(sha, parent + path + "/");
      else if (type === "blob" && mode === "100644") {
        if (!await exists(repo, sha, "blob")) {
          const file = await api<{ encoding: string; content: string }>("/git/blobs/" + sha);
          if (file.encoding !== "base64") throw new Error("GitHub could not return a complete file.");
          const blob = Buffer.from(file.content, "base64");
          verify(sha, await git.writeBlob({ ...repo, blob }));
        }
      } else throw new Error("Unsupported GitHub file type: " + parent + path);
      tree.push({ path, mode, oid: sha, type });
    }
    verify(oid, await git.writeTree({ ...repo, tree }));
    checkSize(repo.files);
  }

  const visiting = new Set<string>();
  async function downloadCommit(sha: string): Promise<string> {
    signal.throwIfAborted();
    const known = local.get(id(sha)) ?? sha;
    if (await exists(repo, known, "commit")) return remember(sha, known);
    if (visiting.has(sha)) throw new Error("Invalid GitHub commit graph.");
    visiting.add(sha);
    progress?.("Fetching commit " + short(sha));
    const data = await api<ApiCommit>("/git/commits/" + sha);
    const parent: string[] = [];
    for (const item of data.parents) parent.push(await downloadCommit(item.sha));
    await downloadTree(data.tree.sha);
    const { signature, payload } = data.verification ?? {};
    if (signature && payload && parent.every((p, i) => p === data.parents[i].sha)) {
      const boundary = payload.indexOf("\n\n");
      if (boundary > 0) {
        const signed = payload.slice(0, boundary) + "\ngpgsig " + signature.replaceAll("\n", "\n ") + payload.slice(boundary);
        const exact = await git.writeObject({ ...repo, type: "commit", format: "content", object: Buffer.from(signed) });
        if (exact === sha) return remember(sha, exact);
      }
    }
    const oid = await git.writeCommit({ ...repo, commit: { parent, tree: data.tree.sha, message: data.message,
      author: fromApi(data.author), committer: fromApi(data.committer) } });
    return remember(sha, oid);
  }

  // Reuse objects reachable from a published parent. A small edit should
  // never upload every unchanged PDF in the Forest again.
  const sent = new Set<string>();
  async function uploadTree(oid: string, previous?: string) {
    if (oid === previous || sent.has(oid)) return;
    const old = new Map((previous ? (await git.readTree({ ...repo, oid: previous })).tree : []).map(entry => [entry.path, entry]));
    const { tree } = await git.readTree({ ...repo, oid });
    for (const entry of tree) {
      const prior = old.get(entry.path);
      if (prior?.oid === entry.oid || sent.has(entry.oid)) continue;
      if (entry.type === "tree") await uploadTree(entry.oid, prior?.type === "tree" ? prior.oid : undefined);
      else {
        const { blob } = await git.readBlob({ ...repo, oid: entry.oid });
        if (blob.byteLength > 100 * 1024 * 1024) throw new Error("GitHub files cannot exceed 100 MiB.");
        const result = await api<ObjectId>("/git/blobs", "POST", { encoding: "base64", content: Buffer.from(blob).toString("base64") });
        verify(entry.oid, result.sha);
        sent.add(entry.oid);
      }
    }
    const result = await api<ObjectId>("/git/trees", "POST", {
      tree: tree.map(({ path, mode, type, oid }) => ({ path, mode, type, sha: oid })),
    });
    verify(oid, result.sha);
    sent.add(oid);
  }

  async function uploadCommit(oid: string): Promise<string> {
    signal.throwIfAborted();
    const known = upstream.get(oid);
    if (known) return known;
    const { commit } = await git.readCommit({ ...repo, oid });
    const parents: string[] = [];
    for (const item of commit.parent) parents.push(await uploadCommit(item));
    progress?.("Pushing commit " + short(oid));
    const previous = commit.parent.length ? (await git.readCommit({ ...repo, oid: commit.parent[0] })).commit.tree : undefined;
    await uploadTree(commit.tree, previous);
    const result = await api<ObjectId>("/git/commits", "POST", { parents, tree: commit.tree, message: commit.message,
      author: toApi(commit.author), committer: toApi(commit.committer) });
    remember(result.sha, oid);
    return result.sha;
  }

  return {
    async fetch(branch?: string) {
      const ref = branch ?? branchName((await api<{ default_branch: string }>("")).default_branch);
      const sha = await tip(ref);
      if (!sha) {
        if (!(await api<unknown[]>("/branches")).length) return { branch: ref, oid: null };
        throw new Error("GitHub branch not found: " + ref);
      }
      const oid = await downloadCommit(sha);
      save();
      return { branch: ref, oid };
    },
    async push(branch: string, head: string) {
      let current = await tip(branch);
      if (!current && !(await api<unknown[]>("/branches")).length) {
        // The refs API requires an existing branch. Ask before making the
        // first commit, then fast-forward it with a two-parent merge. Neither
        // the bootstrap nor the original local commits are rewritten.
        const info = await api<{ default_branch: string }>("");
        if (info.default_branch !== branch) throw new Error("Push the default branch " + info.default_branch + " first.");
        if (!await connection.initialize(branch)) throw new Error("GitHub initialization canceled.");
        if ((await api<unknown[]>("/branches")).length) throw new Error("The repository changed. Fetch and try again.");
        const created = await api<{ commit: ObjectId & { parents: ObjectId[] } }>("/contents/.gitignore", "PUT", {
          message: "Initialize Forest repository",
          content: Buffer.from("/.meta/provider-traffic/\n/.meta/file-backups/\n").toString("base64"),
        });
        current = id(created.commit.sha);
        if (created.commit.parents.length) throw new Error("GitHub received another commit. Fetch before continuing.");
        const seed = await downloadCommit(current);
        const identity = { ...await author(repo), timestamp: Math.floor(Date.now() / 1000) };
        const { commit } = await git.readCommit({ ...repo, oid: head });
        head = await git.writeCommit({ ...repo, commit: { tree: commit.tree, parent: [head, seed],
          author: identity, committer: identity, message: "Connect Forest to " + slug } });
      } else if (current) {
        const oid = local.get(current) ?? current;
        if (head !== oid && (!await exists(repo, oid, "commit") || !await git.isDescendent({ ...repo, oid: head, ancestor: oid }))) {
          throw new Error("GitHub has changes that are missing locally. Fetch and review them before pushing.");
        }
        remember(current, oid);
      }
      const sha = await uploadCommit(head);
      save();
      if (!current) await api("/git/refs", "POST", { ref: "refs/heads/" + branch, sha });
      else if (sha !== current) await api("/git/refs/heads/" + branch, "PATCH", { sha, force: false });
      return head;
    },
  };
}
