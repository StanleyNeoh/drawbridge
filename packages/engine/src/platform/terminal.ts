import { basename } from "node:path";
import type { Tree } from "./archives";
import { element, sheet } from "./dialogs";
import { access } from "./git/access";
import { execute } from "./git/commands";
import { publish } from "./git/persistence";
import { complete, safeToEcho, words } from "./git/shell";
import { clone } from "./git/sync";
import { activeRoot, createLibrary, forestFiles } from "./library";
import { openClone } from "./client";

function message(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return "Canceled.";
  return error instanceof Error ? error.message : "Git command failed.";
}

export async function chooseClone() {
  const modal = sheet("Clone Git repository", "db-git-access");
  const form = element("form");
  form.autocomplete = "off";
  const url = element("input");
  url.placeholder = "https://github.com/owner/repository";
  url.setAttribute("aria-label", "HTTPS repository URL");
  url.type = "url";
  url.required = true;
  url.autofocus = true;
  url.spellcheck = false;
  const branch = element("input");
  branch.placeholder = "Default branch";
  branch.setAttribute("aria-label", "Branch (optional)");
  branch.spellcheck = false;
  const status = element("p");
  status.role = "status";
  const submit = element("button", "Continue", "primary");
  const cancel = element("button", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => modal.close();
  const footer = element("footer");
  footer.append(cancel, submit);
  form.append(url, branch, status, footer);
  modal.append(element("p", "Clone a GitHub or HTTPS repository into a new local Forest. Use a URL without credentials."), form);
  const controller = new AbortController();
  let root: string | undefined;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = url.disabled = branch.disabled = true;
    try {
      const { files, name } = await clone(url.value.trim(), access(controller.signal, text => { status.textContent = text; }),
        branch.value.trim() || undefined);
      controller.signal.throwIfAborted();
      root = await createLibrary(name, files, true);
      modal.close();
    } catch (error) { status.textContent = message(error, controller.signal); }
    finally { submit.disabled = url.disabled = branch.disabled = false; }
  };
  modal.showModal();
  url.focus();
  await new Promise<void>(resolve => modal.addEventListener("close", () => {
    controller.abort();
    resolve();
  }, { once: true }));
  return root;
}

export function showTerminal(showCheckout: typeof import("../renderer/main").showCheckout) {
  const root = activeRoot();
  if (!root || document.querySelector("dialog[open]")) return;
  const modal = sheet("Forest terminal", "db-terminal");
  const context = element("span", basename(root), "db-terminal-context");
  modal.querySelector("h2")!.after(context);
  const log = element("div", undefined, "db-terminal-output");
  log.setAttribute("aria-label", "Command output");
  log.role = "log";
  log.tabIndex = 0;
  const progress = element("span", "", "db-terminal-progress");
  progress.role = "status";
  const prompt = element("span", "/ $", "db-terminal-prompt");
  const form = element("form");
  form.autocomplete = "off";
  const input = element("input");
  input.spellcheck = false;
  input.autofocus = true;
  input.autocapitalize = "off";
  input.setAttribute("autocorrect", "off");
  input.setAttribute("aria-label", "Terminal command");
  input.placeholder = "Enter a command";
  input.maxLength = 4096;
  const run = element("button", "Run", "primary");
  form.append(prompt, input, run);
  const actions = element("div", undefined, "db-terminal-actions");
  let cwd = "";
  let busy: AbortController | undefined;
  let snapshot: Tree = new Map();
  let historyIndex = 0;
  let draft = "";
  const history: string[] = [];

  function print(text: string, kind = "") {
    if (!text) return;
    const clean = text.replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "�");
    const line = element("pre", clean.length > 64000 ? clean.slice(0, 64000) + "\n… Output truncated." : clean, kind);
    log.append(line);
    while (log.childElementCount > 200) log.firstElementChild!.remove();
    log.scrollTop = log.scrollHeight;
  }
  async function showPrompt(files: Tree) {
    snapshot = files;
    const head = await files.get(".git/HEAD")?.slice(0, 256).text();
    const branch = head?.trim().replace(/^ref: refs\/heads\//, "");
    context.textContent = basename(root!) + (branch ? "  /  " + branch : "");
    prompt.textContent = "/" + cwd + " $";
    prompt.title = "/" + cwd;
  }
  function cancel() { busy?.abort(); }
  async function submit(raw: string) {
    if (busy) return;
    const line = raw.trim();
    input.value = "";
    if (!line) return;
    if (!safeToEcho(line)) {
      print("Keep credentials out of commands. Enter them in the access prompt.", "db-alert");
      return;
    }
    if (line === "exit") { modal.close(); return; }
    if (line === "clear") { log.replaceChildren(); return; }
    if (history.at(-1) !== line) history.push(line);
    if (history.length > 100) history.shift();
    draft = "";
    historyIndex = history.length;
    print(prompt.textContent + " " + line, "db-terminal-command");
    busy = new AbortController();
    const { signal } = busy;
    input.readOnly = true;
    run.textContent = "Cancel";
    progress.textContent = "Reading Forest…";
    try {
      if (activeRoot() !== root) throw new Error("The active Forest changed. Reopen the terminal.");
      const [command, subcommand] = words(line);
      const needsRepository = command === "git" && subcommand && !["help", "--help", "clone"].includes(subcommand);
      const before = await forestFiles(root!, needsRepository ? "git" : "browse");
      signal.throwIfAborted();
      const result = await execute(before, cwd, line, access(signal, text => { progress.textContent = text; }));
      signal.throwIfAborted();
      if (result.cloneName && result.files) {
        const copy = await openClone(result.cloneName, result.files);
        modal.close();
        await showCheckout(copy);
        return;
      }
      if (result.files) {
        const restored = await publish(root!, before, result.files);
        if (restored && !await showCheckout(restored)) {
          throw new Error("Checkout saved. Reopen the Forest to reload the workbench.");
        }
      }
      cwd = result.cwd;
      await showPrompt(result.files ?? before);
      print(result.text);
    } catch (error) {
      print(message(error, signal), "db-alert");
    } finally {
      busy = undefined;
      progress.textContent = "";
      run.textContent = "Run";
      input.readOnly = false;
      if (modal.open) input.focus();
    }
  }

  for (const command of ["ls", "git status", "git diff", "git log --oneline", "help"]) {
    const button = element("button", command);
    button.onclick = () => { if (!busy) void submit(command); };
    actions.append(button);
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (busy) cancel();
    else void submit(input.value);
  };
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.ctrlKey && event.key === "c" && !window.getSelection()?.toString() && input.selectionStart === input.selectionEnd) {
      event.preventDefault();
      cancel();
      input.value = "";
    }
    if (busy) return;
    if (event.ctrlKey && event.key === "l") { event.preventDefault(); log.replaceChildren(); }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      if (historyIndex === history.length) draft = input.value;
      historyIndex = Math.max(0, Math.min(history.length, historyIndex + (event.key === "ArrowUp" ? -1 : 1)));
      input.value = history[historyIndex] ?? draft;
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (event.key === "Tab" && !event.shiftKey && input.value && input.selectionStart === input.value.length) {
      const choices = complete(snapshot, cwd, input.value);
      if (!choices.length) return;
      event.preventDefault();
      if (choices.length === 1) input.value = choices[0];
      else print(choices.slice(0, 60).join("\n"));
    }
  };
  modal.addEventListener("close", cancel, { once: true });
  modal.append(log, progress, actions, form);
  print("Browse this Forest with ls and cd. Type help for commands or git help for sync.\nUse Tab to complete a path and ↑ ↓ to recall commands.", "db-terminal-guide");
  modal.showModal();
  input.focus();
  void forestFiles(root, "browse").then(files => { if (modal.open && !busy && !history.length) void showPrompt(files); })
    .catch(error => print(message(error, new AbortController().signal), "db-alert"));
}
