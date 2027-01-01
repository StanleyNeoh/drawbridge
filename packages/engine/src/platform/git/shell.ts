import type { Tree } from "../archives";
import { validatePath } from "../archives";
import { privatePath } from "./filesystem";

export const help = [
  "Browse    pwd   ls [-la] [path]   cd [path]   tree [path]   find [path] [-name pattern]",
  "Read      cat file   head|tail [-n 10] file   wc [-lwc] file   grep [-irn] text path",
  "Save      git init   git status   git add .   git diff --staged   git commit -m \"Message\"",
  "Review    git log --oneline   git diff   git restore --staged path   git branch   git switch -c name",
  "Sync      git clone URL   git remote add origin URL   git fetch   git pull   git push -u origin main",
  "More      git help   clear   exit   Tab completes paths   ↑ ↓ history   Ctrl+C cancels",
  "",
  "Paths start at the current Forest (/). Quote names with spaces. Use the editor to change files.",
  "Git includes documents, notes and conversations. Review staged changes before sharing a private repository.",
].join("\n");

export const gitHelp = [
  "git init [-b branch]                Start Git in this Forest",
  "git config user.name|user.email [value]",
  "git status [-s]                     Review staged and local changes",
  "git add <path…> | git add -A        Stage files, including deletions",
  "git restore --staged <path…>        Unstage without changing files",
  "git diff [--staged] [--] [path…]    Inspect local or staged changes",
  "git diff [--name-only] ref ref      Compare two branches or commits",
  "git commit -m \"Message\"             Record the staged snapshot",
  "git log [--oneline] [-n 20] [ref]   Read history",
  "git branch [-a] [name]              List branches or create one",
  "git switch [-c] name [start]        Switch branches or create from a ref",
  "git show ref[:path]                 Inspect a commit or its file contents",
  "git merge [--ff-only] ref           Combine changes on a clean branch",
  "git merge --allow-unrelated-histories ref   Join independent histories after review",
  "git merge -X ours|theirs ref        Use that side for every conflicting file",
  "git clone [-b branch] URL [name]    Open a new local Forest",
  "git remote [-v]                     List remotes",
  "git remote add|set-url name URL     Set a remote",
  "git remote get-url|remove name      Inspect or remove a remote",
  "git fetch [remote] [branch]         Download history without changing files",
  "git pull [remote] [branch]          Fast-forward a clean Forest",
  "git push [-u] [remote] [branch]     Publish commits without forcing",
  "",
  "Use GitHub or a CORS-enabled HTTPS Git server. Enter credentials only in the access prompt.",
].join("\n");

export const commands = ["help", "clear", "exit", "pwd", "ls", "cd", "tree", "find", "cat", "head", "tail", "wc", "grep", "git"];
const gitCommands = ["help", "init", "config", "status", "add", "restore", "diff", "commit", "log", "branch", "switch", "checkout", "merge", "show", "clone", "remote", "fetch", "pull", "push"];

// Parse arguments only. No substitutions, pipes, script evaluation or
// forwarding unknown commands to a system shell (including on desktop).
export function words(input: string) {
  if (input.length > 4096 || /[\x00-\x08\x0a-\x1f\x7f]/.test(input)) throw new Error("Enter a single command of up to 4,096 characters.");
  const parts = [];
  let token = "", quote = "", escaped = false, started = false;
  for (const c of input) {
    if (escaped) { token += c; escaped = false; }
    else if (c === "\\" && quote !== "'") { escaped = true; started = true; }
    else if (quote) { if (c === quote) quote = ""; else token += c; }
    else if (c === "'" || c === '"') { quote = c; started = true; }
    else if (/\s/.test(c)) {
      if (started) parts.push(token);
      token = ""; started = false;
    } else if (/[;|&<>]/.test(c)) throw new Error("Run one command at a time. Quote special characters in file names.");
    else { token += c; started = true; }
  }
  if (quote || escaped) throw new Error("Close the quote or escape before running the command.");
  if (started) parts.push(token);
  return parts;
}

export function safeToEcho(input: string) {
  return !/https?:\/\/[^\s]*[@?#]|(?:github_pat_|gh[pousr]_|glpat-)\S+|(?:password|token|authorization|credential\.)\s*[=: ]/i.test(input);
}

export function relative(cwd: string, arg: string) {
  const root = arg.startsWith("/") || arg === "~" || arg.startsWith("~/");
  const parts = root || !cwd ? [] : cwd.split("/");
  for (const part of arg.replace(/^~(?=\/|$)/, "").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) throw new Error("The Forest root is /.");
      parts.pop();
    } else parts.push(part);
  }
  const name = parts.join("/");
  if (name) validatePath(name);
  if (privatePath(name)) throw new Error("That path is reserved for local use.");
  return name;
}

function visible(files: Tree, root: string, recursive: boolean, hidden: boolean) {
  const prefix = root ? root + "/" : "";
  const entries: string[] = [];
  for (const name of files.keys()) {
    if (!name.startsWith(prefix) || privatePath(name)) continue;
    const rest = name.slice(prefix.length);
    if ((!recursive && rest.includes("/")) || (!hidden && /(^|\/)\./.test(rest))) continue;
    entries.push(name);
  }
  return entries.sort();
}

export function complete(files: Tree, cwd: string, input: string) {
  const match = /^((?:.*\s)?)([^\s]*)$/.exec(input);
  if (!match) return [];
  const [, before, partial] = match;
  if (!before || before === "git ") {
    return (before ? gitCommands : commands).filter(item => item.startsWith(partial)).map(item => before + item + " ");
  }
  const prefix = partial.slice(0, partial.lastIndexOf("/") + 1);
  let parent;
  try { parent = relative(cwd, prefix); } catch { return []; }
  return visible(files, parent, false, true).filter(name => name.split("/").at(-1)!.startsWith(partial.slice(prefix.length)))
    .map(name => before + (prefix + name.split("/").at(-1)).replace(/[\s\\'";|&<>]/g, "\\$&") + (files.get(name) ? " " : "/"));
}

function flag(args: string[], allowed: string) {
  let flags = "";
  while (args[0]?.startsWith("-")) {
    const part = args.shift()!;
    if (part === "--") break;
    if (part === "-" || [...part.slice(1)].some(c => !allowed.includes(c))) throw new Error("Unsupported option. Type help for usage.");
    flags += part.slice(1);
  }
  return flags;
}

export function count(value: string, max = 1000) {
  if (!/^\d+$/.test(value) || +value < 1 || +value > max) throw new Error("Choose a number from 1 to " + max + ".");
  return +value;
}

async function read(data: Blob, quiet = false) {
  if (data.size <= 1024 * 1024) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await data.arrayBuffer());
      if (!text.includes("\0")) return text;
    } catch { /* Not UTF-8. */ }
  }
  if (!quiet) throw new Error("Only UTF-8 text up to 1 MiB can be displayed.");
}

function matches(pattern: string, name: string) {
  const parts = pattern.split("*");
  if (parts.length === 1) return name === pattern;
  if (!name.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const next = name.indexOf(part, at);
    if (next < 0) return false;
    at = next + part.length;
  }
  return name.slice(at).endsWith(parts.at(-1)!);
}

export async function browse(files: Tree, cwd: string, cmd: string, args: string[]) {
  const result = (text: string) => ({ cwd, text });
  function path(arg = ".") {
    const name = relative(cwd, arg);
    if (name && !files.has(name)) throw new Error("Path not found: " + arg);
    return name;
  }
  if (cmd === "pwd" && !args.length) return result("/" + cwd);
  if (cmd === "cd" && args.length <= 1) {
    const name = path(args[0] ?? "/");
    if (files.get(name)) throw new Error("Choose a directory.");
    return { cwd: name, text: "" };
  }
  if (cmd === "ls" || cmd === "tree" || cmd === "find") {
    const flags = cmd === "find" ? "" : flag(args, "la");
    const root = path(args[0] && args[0] !== "-name" ? args.shift() : ".");
    const pattern = cmd === "find" && args.length === 2 && args[0] === "-name" ? args.splice(0, 2)[1] : "*";
    if (args.length) throw new Error("Type help to see available options.");
    const names = files.get(root) ? [root] : visible(files, root, cmd !== "ls", cmd === "find" || flags.includes("a"));
    const lines = [];
    for (const name of names) {
      const item = files.get(name);
      const leaf = name.split("/").at(-1)!;
      if (!matches(pattern, leaf)) continue;
      const indent = cmd === "tree" ? "  ".repeat(Math.max(0, name.split("/").length - (root ? root.split("/").length : 0) - 1)) : "";
      const size = flags.includes("l") ? String(item?.size ?? "dir").padStart(10) + "  " : "";
      lines.push(indent + size + (cmd === "find" ? "/" + name : leaf) + (item ? "" : "/"));
    }
    return result(lines.join("\n"));
  }
  if (cmd === "grep") {
    const flags = flag(args, "rin");
    const query = args.shift();
    if (!query || args.length > 1) throw new Error("Usage: grep [-irn] text [path]");
    const folder = path(args[0]);
    if (!files.get(folder) && !flags.includes("r")) throw new Error("Use grep -r to search a directory.");
    const candidates = files.get(folder) ? [folder] : visible(files, folder, true, false);
    const normalize = (s: string) => flags.includes("i") ? s.toLowerCase() : s;
    const lines: string[] = [];
    for (const name of candidates) {
      const item = files.get(name);
      if (!item) continue;
      const text = await read(item, true);
      if (!text) continue;
      for (const [i, line] of text.split("\n").entries()) {
        if (normalize(line).includes(normalize(query))) lines.push(name + ":" + (flags.includes("n") ? i + 1 + ":" : "") + line.slice(0, 1024));
        if (lines.length === 500) return result([...lines, "Showing the first 500 matches."].join("\n"));
      }
    }
    return result(lines.join("\n") || "No matches.");
  }
  if (["cat", "head", "tail", "wc"].includes(cmd)) {
    const flags = cmd === "wc" ? flag(args, "lwc") : "";
    const n = (cmd === "head" || cmd === "tail") && args[0] === "-n" ? count(args.splice(0, 2)[1]) : 10;
    if (args.length !== 1) throw new Error("Specify one file.");
    const item = files.get(path(args[0]));
    if (!item) throw new Error("Choose a file.");
    const text = (await read(item))!;
    if (cmd === "cat") return result(text);
    if (cmd === "wc") {
      const values = { l: text.split("\n").length - 1, w: text.match(/\S+/g)?.length ?? 0, c: item.size };
      return result(Object.entries(values).filter(([key]) => !flags || flags.includes(key)).map(([, n]) => n).join(" ") + " " + args[0]);
    }
    const lines = text.replace(/\n$/, "").split("\n");
    return result((cmd === "head" ? lines.slice(0, n) : lines.slice(-n)).join("\n"));
  }
  throw new Error("Unknown Forest command or arguments. Type help for a list.");
}
