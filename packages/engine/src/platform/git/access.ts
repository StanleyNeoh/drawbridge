import { invoke } from "@tauri-apps/api/core";
import { Buffer } from "buffer";
import { element, messageBox, sheet } from "../dialogs";
import { native } from "../runtime";
import type { Access, Credentials, Destination, Operation, Request } from "./transport";

function nativeRequest(): Request {
  const nonce = crypto.randomUUID();
  return async (url, init) => {
    const match = /^(https:\/\/.+)\/(info\/refs\?service=)?git-(upload|receive)-pack$/.exec(url);
    if (!match || (match[2] ? init.method !== "GET" : init.method !== "POST")) throw new Error("Unexpected Git endpoint.");
    const push = match[3] === "receive";
    const body = init.body ? Buffer.from(await new Response(init.body).arrayBuffer()).toString("base64") : null;
    const bytes = await invoke<ArrayBuffer | number[]>("git_exchange", {
      remote: match[1], push, nonce, body, authorization: new Headers(init.headers).get("Authorization"),
    });
    init.signal?.throwIfAborted();
    return new Response(Array.isArray(bytes) ? new Uint8Array(bytes) : bytes, { headers: {
      "Content-Type": "application/x-git-" + match[3] + "-pack-" + (match[2] ? "advertisement" : "result"),
    } });
  };
}

function authorize(target: Destination, action: Operation, branch: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const title = action[0].toUpperCase() + action.slice(1);
  const modal = sheet(title + " " + (branch || "repository"), "db-git-access");
  const form = element("form");
  form.autocomplete = "off";
  const user = element("input");
  user.setAttribute("aria-label", "Git username");
  user.placeholder = "Git username (optional)";
  user.autocomplete = "off";
  user.spellcheck = false;
  const secret = element("input");
  secret.type = "password";
  secret.setAttribute("aria-label", "Access token");
  secret.placeholder = "Access token" + (action === "push" && target.github ? "" : " (optional)");
  secret.autocomplete = "new-password";
  secret.required = action === "push" && !!target.github;
  const cancel = element("button", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => modal.close();
  const confirm = element("button", title, "primary");
  const footer = element("footer");
  footer.append(cancel, confirm);
  if (!target.github) form.append(user);
  form.append(secret, footer);
  modal.append(element("code", target.url),
    element("p", action === "push"
      ? "This sends committed files and their history, including notes, conversations and attachments. Check who can read this repository."
      : "Only open repositories you trust. Public repositories usually allow anonymous reads."),
    element("p", "Credentials go directly to " + (target.github && !native ? "api.github.com" : new URL(target.url).host) + " for this command only."), form);
  let value: Credentials | undefined;
  form.onsubmit = event => {
    event.preventDefault();
    value = { username: user.value, token: secret.value };
    secret.value = "";
    modal.close();
  };
  return new Promise<Credentials>((resolve, reject) => {
    const close = () => modal.close();
    signal.addEventListener("abort", close, { once: true });
    modal.addEventListener("close", () => {
      signal.removeEventListener("abort", close);
      secret.value = "";
      if (value) resolve(value);
      else reject(new Error("Canceled."));
    }, { once: true });
    modal.showModal();
    (target.github ? secret : user).focus();
  });
}

export function access(signal: AbortSignal, progress: (text: string) => void): Access {
  return { signal, progress, native, request: native ? nativeRequest() : undefined,
    confirmInitialization: async (target, branch) => {
      const { response } = await messageBox({ title: "Initialize empty GitHub repository?",
        message: target.url + " has no branches.",
        detail: "Create a first commit with a temporary .gitignore, then merge your commits into " + branch +
          ". The final files will match your local commit. If the push stops early, the first commit can remain on GitHub.",
        buttons: ["Cancel", "Initialize and push"], defaultId: 0, cancelId: 0, signal });
      return response === 1;
    },
    authorize: (target, action, branch) => authorize(target, action, branch, signal) };
}
