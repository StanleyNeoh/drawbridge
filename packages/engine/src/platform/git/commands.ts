import * as git from "isomorphic-git";
import type { Tree } from "../archives";
import { checkSize, gitWorkspace, type GitWorkspace } from "./filesystem";
import { branchName, changes, checkout, commit, configure, currentBranch, diff, initialize, log, resolve, stage, status } from "./repository";
import { merge } from "./merge";
import { browse, count, gitHelp, help, relative, safeToEcho, words } from "./shell";
import { clone, fastForward, remoteCommand, sync, track } from "./sync";
import type { Access } from "./transport";

export type Result = { text: string; cwd: string; files?: Tree; cloneName?: string };

async function revision(repo: GitWorkspace, name: string) {
  if (!name) throw new Error("Specify a branch or commit.");
  if (/^[a-f0-9]{7,40}$/.test(name)) return git.expandOid({ ...repo, oid: name });
  const ref = name === "HEAD" ? name : branchName(name);
  const oid = await resolve(repo, ref);
  if (!oid) throw new Error("Unknown branch or commit: " + name);
  return oid;
}

async function switchBranch(repo: GitWorkspace, name: string, start: string | undefined, create: boolean, stay = false) {
  const ref = "refs/heads/" + branchName(name);
  const existing = await resolve(repo, ref);
  if (create) {
    if (existing) throw new Error("This branch already exists.");
    const oid = await revision(repo, start ?? "HEAD");
    if (stay) await git.writeRef({ ...repo, ref, value: oid });
    else await checkout(repo, name, oid);
    if (start && start.includes("/") && await resolve(repo, "refs/remotes/" + start) === oid) {
      const [remote, ...path] = start.split("/");
      await track(repo, remote, name, path.join("/"));
    }
  } else {
    if (!existing) throw new Error("Unknown local branch. Use git switch -c name origin/name to track a fetched branch.");
    await checkout(repo, name, existing);
  }
  return (stay ? "Created " : "Switched to ") + name + ".";
}

async function gitCommand(repo: GitWorkspace, cwd: string, args: string[], access: Access) {
  const cmd = args.shift();
  const paths = () => {
    if (args[0] === "--") args.shift();
    else if (args.some(arg => arg.startsWith("-"))) throw new Error("Unsupported option. See git help.");
    return args.map(arg => relative(cwd, arg));
  };
  if (cmd === "init") {
    if (args.length && (args[0] !== "-b" || args.length !== 2)) throw new Error("Usage: git init [-b branch]");
    await initialize(repo, args[1]);
    return "Initialized a Git repository in this Forest on " + await currentBranch(repo) + ".";
  }
  if (!repo.files.has(".git/HEAD")) throw new Error("Use git init to start a repository or git clone URL to open one.");
  if (cmd === "config") {
    const [path, value] = args;
    if (!["user.name", "user.email"].includes(path) || args.length > 2) throw new Error("Use git config user.name or git config user.email.");
    if (value !== undefined) {
      if (!value.trim() || value.length > 240 || /[<>"\\#;\r\n]/.test(value) || (path === "user.email" && !/^\S+@\S+$/.test(value))) {
        throw new Error("Enter a valid Git author name or email.");
      }
      await configure(repo, path, value.trim());
    }
    return String(await git.getConfig({ ...repo, path }) ?? "Unset");
  }
  if (cmd === "remote") return remoteCommand(repo, args);
  if (cmd === "push" || cmd === "pull" || cmd === "fetch") return sync(repo, access, cmd, args);
  if (cmd === "status" && (!args.length || (args.length === 1 && ["-s", "--short"].includes(args[0])))) return status(repo, !!args.length);
  if (cmd === "add" && args.length) {
    if (args.length === 1 && ["-A", "--all"].includes(args[0])) return stage(repo, [""]);
    const files = paths();
    if (files.length) return stage(repo, files);
  }
  if (cmd === "restore" && args[0] === "--staged" && args.length >= 2) {
    args.shift();
    return stage(repo, paths(), true);
  }
  if (cmd === "reset" && (!args.length || args[0] === "--" || args[0] === "HEAD")) {
    if (args[0] === "HEAD") args.shift();
    return stage(repo, args.length ? paths() : [""], true);
  }
  if (cmd === "diff") {
    let staged = false, namesOnly = false;
    while (args.length && ["--staged", "--cached", "--name-only"].includes(args[0])) {
      if (args.shift() === "--name-only") namesOnly = true;
      else staged = true;
    }
    const commits: string[] = [];
    if (args[0]?.includes("..") && !args[0].startsWith("../") && args[0].split("..").length === 2) {
      const [left, right] = args.shift()!.split("..");
      commits.push(await revision(repo, left || "HEAD"), await revision(repo, right || "HEAD"));
    } else {
      while (args.length && args[0] !== "--" && commits.length < 2) {
        const arg = args[0];
        if (!/^[\w][\w./-]*$/.test(arg) || arg.includes("..")) break;
        const oid = /^[a-f0-9]{7,40}$/.test(arg) ? await revision(repo, arg) : await resolve(repo, arg);
        if (!oid) break;
        commits.push(oid);
        args.shift();
      }
    }
    if (staged && commits.length > 1) throw new Error("Use a single ref with --staged.");
    return diff(repo, staged, paths(), { from: commits[0], to: commits[1], namesOnly });
  }
  if (cmd === "commit") {
    if (args.length !== 2 || !["-m", "-am", "-ma"].includes(args[0])) throw new Error('Usage: git commit -m "Message"');
    if (args[0].includes("a")) await stage(repo, (await changes(repo)).filter(([, head]) => head).map(row => row[0]));
    return commit(repo, args[1]);
  }
  if (cmd === "log") {
    let one = false, n = 20, ref: string | undefined;
    while (args.length) {
      const arg = args.shift()!;
      if (arg === "--oneline") one = true;
      else if (arg === "-n") n = count(args.shift() ?? "");
      else if (/^-\d+$/.test(arg)) n = count(arg.slice(1));
      else if (!ref) ref = await revision(repo, arg);
      else throw new Error("Usage: git log [--oneline] [-n 20] [ref]");
    }
    return log(repo, n, one, ref);
  }
  if (cmd === "show" && args.length <= 1) {
    const spec = args[0] || "HEAD";
    const separator = spec.indexOf(":");
    if (separator < 0) {
      const to = await revision(repo, spec);
      const { commit } = await git.readCommit({ ...repo, oid: to });
      const patch = await diff(repo, false, [], { from: commit.parent[0], to });
      return await log(repo, 1, false, to) + "\n\n" + patch;
    }
    const oid = await revision(repo, spec.slice(0, separator) || "HEAD");
    const filepath = relative("", spec.slice(separator + 1));
    if (!filepath) throw new Error("Specify a file relative to the Forest root.");
    const { blob } = await git.readBlob({ ...repo, oid, filepath });
    if (blob.length > 1024 * 1024 || blob.includes(0)) return "Binary or large file: " + filepath;
    return new TextDecoder("utf-8", { fatal: true }).decode(blob);
  }
  if (cmd === "branch") {
    if (!args.length || (args.length === 1 && args[0] === "-a")) {
      const current = await currentBranch(repo);
      const names = new Set([current, ...await git.listBranches(repo)]);
      const lines = [...names].map(name => (name === current ? "* " : "  ") + name);
      if (args.length) for (const { remote } of await git.listRemotes(repo)) {
        for (const name of await git.listBranches({ ...repo, remote })) if (name !== "HEAD") lines.push("  remotes/" + remote + "/" + name);
      }
      return lines.join("\n");
    }
    if (args.length <= 2) return switchBranch(repo, args[0], args[1], true, true);
  }
  if (cmd === "switch" || cmd === "checkout") {
    const create = args[0] === (cmd === "switch" ? "-c" : "-b");
    if (create) args.shift();
    if (args.length === 1 || (create && args.length === 2)) return switchBranch(repo, args[0], args[1], create);
  }
  if (cmd === "merge" && args.length === 2 && args[0] === "--ff-only") return fastForward(repo, await revision(repo, args[1]));
  if (cmd === "merge") {
    const allowUnrelated = args[0] === "--allow-unrelated-histories";
    if (allowUnrelated) args.shift();
    if (args.length === 1) return merge(repo, args[0], await revision(repo, args[0]), { allowUnrelated });
    if (args.length === 3 && args[0] === "-X" && (args[1] === "ours" || args[1] === "theirs")) {
      return merge(repo, args[2], await revision(repo, args[2]), { allowUnrelated, preference: args[1] });
    }
  }
  throw new Error("Unsupported Git command or arguments. Type git help for usage.");
}

export async function execute(files: Tree, cwd: string, input: string, access: Access): Promise<Result> {
  if (!safeToEcho(input)) throw new Error("Keep credentials out of commands. Enter them in the access prompt.");
  const [command, ...args] = words(input);
  if (!command || command === "help") return { cwd, text: help };
  if (command !== "git") return browse(files, cwd, command, args);
  if (!args.length || args[0] === "help" || args[0] === "--help") return { cwd, text: gitHelp };
  if (args[0] === "clone") {
    args.shift();
    const ref = ["-b", "--branch"].includes(args[0]) ? args.splice(0, 2)[1] : undefined;
    if (args.length < 1 || args.length > 2) throw new Error("Usage: git clone [-b branch] URL [Forest name]");
    const copy = await clone(args[0], access, ref);
    return { cwd: "", text: "Cloned " + copy.branch + ".", files: copy.files, cloneName: args[1] || copy.name };
  }
  checkSize(files);
  const repo = gitWorkspace(files);
  const text = await gitCommand(repo, cwd, args, access);
  checkSize(repo.files);
  return { cwd: !cwd || repo.files.has(cwd) ? cwd : "", text, files: repo.files };
}
