import * as git from "isomorphic-git";
import { checkSize, gitWorkspace, type GitWorkspace } from "./filesystem";
import { github } from "./github";
import { branchName, checkout, committedManifest, configure, currentBranch, initialize, remoteName, requireClean, resolve, short, treeFiles, upstream } from "./repository";
import { connect, destination, type Access, type Operation } from "./transport";

const tracking = (name: string, branch: string) => "refs/remotes/" + remoteName(name) + "/" + branchName(branch);
const local = (branch: string) => "refs/heads/" + branchName(branch);

export async function addRemote(repo: GitWorkspace, name: string, url: string, replace = false) {
  const remote = remoteName(name);
  if (replace && !await git.getConfig({ ...repo, path: "remote." + remote + ".url" })) throw new Error("Unknown remote.");
  await git.addRemote({ ...repo, remote, url: destination(url).url, force: replace });
}

export async function remoteCommand(repo: GitWorkspace, args: string[]) {
  const [command, name, url] = args;
  if (!args.length || (args.length === 1 && ["-v", "--verbose"].includes(command))) {
    const list = await git.listRemotes(repo);
    return list.map(item => {
      try { return item.remote + (command ? "  " + destination(item.url).url : ""); }
      catch { return item.remote + "  (replace with an HTTPS URL without credentials)"; }
    }).join("\n") || "No remotes. Use git remote add origin https://…";
  }
  const remote = remoteName(name);
  if (args.length === 3 && (command === "add" || command === "set-url")) {
    await addRemote(repo, remote, url, command === "set-url");
    return remote + " → " + destination(url).url;
  }
  if (args.length === 2 && command === "remove") {
    await git.deleteRemote({ ...repo, remote });
    return "Removed " + remote + ".";
  }
  if (args.length === 2 && command === "get-url") return (await getTarget(repo, remote)).url;
  throw new Error("Usage: git remote [-v] | add origin URL | set-url origin URL | get-url origin | remove origin");
}

async function getTarget(repo: GitWorkspace, name: string) {
  const url = await git.getConfig({ ...repo, path: "remote." + remoteName(name) + ".url" });
  if (!url) throw new Error("No remote named " + name + ". Use git remote add " + name + " https://…");
  return destination(url);
}

export async function track(repo: GitWorkspace, name: string, branch: string, remoteBranch = branch) {
  await configure(repo, "branch." + branch + ".remote", remoteName(name));
  await configure(repo, "branch." + branch + ".merge", local(remoteBranch));
}

async function download(repo: GitWorkspace, access: Access, action: Exclude<Operation, "push">, name: string, ref?: string) {
  const target = await getTarget(repo, name);
  const session = await connect(target, access, action, ref);
  access.progress?.("Fetching from " + target.url);
  let result;
  if (session.github) result = await (await github(repo, session, session.github)).fetch(ref);
  else {
    const data = await git.fetch({ ...repo, url: target.url, http: session.http, corsProxy: "", remote: name,
      ref: ref || "HEAD", remoteRef: ref ? local(ref) : "HEAD", singleBranch: true, tags: false });
    const branch = ref ?? branchName(data.defaultBranch?.replace(/^refs\/heads\//, "") || "main");
    result = { branch, oid: data.fetchHead };
  }
  access.signal.throwIfAborted();
  if (result.oid) {
    await treeFiles(repo, result.oid);
    await git.writeRef({ ...repo, ref: tracking(name, result.branch), value: result.oid, force: true });
  }
  checkSize(repo.files);
  return result;
}

export async function clone(url: string, access: Access, ref?: string) {
  const target = destination(url);
  const repo = gitWorkspace(new Map());
  await initialize(repo, ref);
  await addRemote(repo, "origin", target.url);
  const { branch, oid } = await download(repo, access, "clone", "origin", ref && branchName(ref));
  if (oid) await checkout(repo, branch, oid);
  else await git.writeRef({ ...repo, ref: "HEAD", value: local(branch), symbolic: true, force: true });
  await track(repo, "origin", branch);
  return { files: repo.files, name: target.name, branch };
}

export async function fastForward(repo: GitWorkspace, oid: string) {
  const branch = await currentBranch(repo);
  const head = await resolve(repo);
  if (head === oid || (head && await git.isDescendent({ ...repo, oid: head, ancestor: oid }))) return "Already up to date.";
  if (head && !await git.isDescendent({ ...repo, oid, ancestor: head })) {
    throw new Error("Branches have diverged. Your files are unchanged. Use git fetch, inspect the remote branch, then use git merge origin/branch.");
  }
  await checkout(repo, branch, oid);
  return "Fast-forwarded " + branch + " to " + short(oid) + ".";
}

// Check all published history, including any commits created by another
// client. A file removed from HEAD can still be present in an older commit.
async function inspectHistory(repo: GitWorkspace, head: string, signal: AbortSignal) {
  const pending = [head];
  const seen = new Set<string>();
  const trees = new Set<string>();
  while (pending.length) {
    signal.throwIfAborted();
    const oid = pending.pop()!;
    if (seen.has(oid)) continue;
    seen.add(oid);
    const { commit } = await git.readCommit({ ...repo, oid });
    if (!trees.has(commit.tree)) {
      const files = await treeFiles(repo, commit.tree);
      if (oid === head) await committedManifest(repo, files);
      trees.add(commit.tree);
    }
    pending.push(...commit.parent);
  }
}

export async function sync(repo: GitWorkspace, access: Access, action: "fetch" | "pull" | "push", args: string[]) {
  const setUpstream = action === "push" && ["--set-upstream", "-u"].includes(args[0]);
  if (setUpstream || (action === "pull" && args[0] === "--ff-only")) args = args.slice(1);
  if (args.length > 2 || args.some(arg => arg.startsWith("-"))) throw new Error("Usage: git " + action + " [remote] [branch]");
  const current = await currentBranch(repo);
  const targetBranch = await upstream(repo, current);
  const name = remoteName(args[0] ?? targetBranch?.remote ?? "origin");
  const tracked = name === targetBranch?.remote ? targetBranch.branch : current;
  if (action === "push" && !args[1] && tracked !== current) {
    throw new Error("The upstream branch has a different name. Specify the local branch to push, such as git push " + name + " " + current + ".");
  }
  const branch = branchName(args[1] ?? tracked);
  if (action === "push") {
    let head = await resolve(repo, local(branch));
    if (!head) throw new Error("Commit your changes to " + branch + " before pushing.");
    const target = await getTarget(repo, name);
    await inspectHistory(repo, head, access.signal);
    const session = await connect(target, access, action, branch);
    access.progress?.("Pushing " + branch);
    if (session.github) {
      const published = await (await github(repo, session, session.github)).push(branch, head);
      if (published !== head) {
        await git.writeRef({ ...repo, ref: local(branch), value: published, force: true });
        head = published;
      }
    } else {
      const result = await git.push({ ...repo, url: target.url, remote: name, http: session.http, signal: access.signal,
        ref: local(branch), remoteRef: local(branch), corsProxy: "", force: false });
      if (!result.ok || Object.values(result.refs).some(item => !item.ok)) {
        throw new Error("Push rejected. Fetch the latest changes and check branch permissions.");
      }
    }
    await git.writeRef({ ...repo, ref: tracking(name, branch), value: head, force: true });
    if (setUpstream) await track(repo, name, branch);
    return "Pushed " + short(head) + " to " + name + "/" + branch + ".";
  }
  if (action === "pull") await requireClean(repo);
  const { oid } = await download(repo, access, action, name, branch);
  if (!oid) return "The remote is empty.";
  if (action === "fetch") return "Fetched " + name + "/" + branch + " at " + short(oid) + ".";
  return fastForward(repo, oid);
}
