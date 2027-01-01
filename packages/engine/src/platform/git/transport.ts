import { Buffer } from "buffer";
import type { HttpClient } from "isomorphic-git";
import { archiveLimit } from "../archives";

export type Destination = { url: string; name: string; github?: string };
export type Credentials = { username: string; token: string };
export type Request = (url: string, init: RequestInit) => Promise<Response>;
export type Operation = "clone" | "fetch" | "pull" | "push";
export type Access = {
  authorize(destination: Destination, action: Operation, branch?: string): Promise<Credentials>;
  confirmInitialization?(target: Destination, branch: string): Promise<boolean>;
  signal: AbortSignal;
  request?: Request;
  native?: boolean;
  progress?(message: string): void;
};

export function destination(raw: string): Destination {
  const invalid = () => new Error("Use an HTTPS repository URL without credentials, query or fragment. Enter a token only when prompted.");
  if (!/^https:\/\/[^/?#@]+\/[^?#]+$/i.test(raw) || /[\\\s\x00-\x1f\x7f]/.test(raw)) throw invalid();
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid(); }
  if (url.username || url.password || url.protocol !== "https:" || url.hostname.endsWith(".")) throw invalid();
  const path = url.pathname.replace(/\/$/, "");
  if (!path || /%2f|%5c|\/\//i.test(path)) throw invalid();
  let name: string;
  try { name = decodeURIComponent(path.split("/").at(-1)!).replace(/\.git$/i, ""); } catch { throw invalid(); }
  if (!name || name === "." || name === ".." || /[\\/\x00-\x1f]/.test(name)) throw invalid();
  if (url.hostname === "github.com" || url.hostname === "www.github.com") {
    const owner = path.split("/")[1];
    if (url.port || path.split("/").length !== 3 || !/^[a-z0-9-]+$/i.test(owner) || !/^[\w.-]+$/.test(name)) {
      throw new Error("Use https://github.com/OWNER/REPOSITORY for GitHub.");
    }
    const github = owner + "/" + name;
    return { url: "https://github.com/" + github + ".git", name, github };
  }
  return { url: url.origin + path, name };
}

export async function connect(target: Destination, access: Access, action: Operation, branch?: string) {
  const { signal, request = fetch } = access;
  const { username, token } = await access.authorize(target, action, branch);
  if (username.includes(":") || /[\r\n]/.test(username + token)) throw new Error("Invalid Git credentials.");
  // The native client can exchange Git packs directly, even with GitHub.
  // WebViews and browsers use the same repository and credential prompts.
  const github = access.native ? undefined : target.github;
  const login = username || (target.github ? "x-access-token" : "git");
  const authorization = !token ? "" : github ? "Bearer " + token :
    "Basic " + Buffer.from(login + ":" + token).toString("base64");
  let remaining = archiveLimit;
  async function send(url: string, method: string, headers: Headers, body?: BodyInit) {
    signal.throwIfAborted();
    if (authorization) headers.set("Authorization", authorization);
    let response: Response;
    try {
      response = await request(url, {
        method, headers, body, signal, credentials: "omit", redirect: "error",
        cache: "no-store", referrerPolicy: "no-referrer", mode: "cors",
      });
    } catch (error) {
      signal.throwIfAborted();
      if (typeof error === "string" && error.length < 160) throw new Error(error);
      if (access.native) throw new Error("Cannot reach the HTTPS Git server. Check the URL and network connection.");
      throw new Error(github ? "Cannot reach the GitHub API. Check your connection." :
        "Cannot reach the Git server. Use the exact HTTPS URL of a server that allows cross-origin Git requests (CORS).");
    }
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      throw new Error(response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0" ?
        "Git API rate limit reached. Try an authenticated request or wait for the limit to reset." :
        "Access denied. Check the repository and token permissions.");
    }
    return response;
  }
  async function* chunks(response: Response) {
    if (!response.body) return;
    const reader = response.body.getReader();
    try {
      while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        if ((remaining -= value.byteLength) < 0) throw new Error("Git transfer exceeds 512 MiB.");
        yield value;
      }
    } finally { await reader.cancel().catch(() => undefined); }
  }

  const http: HttpClient = {
    async request({ url, method = "GET", headers, body }) {
      // Git config, redirects and remote responses may never redirect a token.
      const service = action === "push" ? "receive" : "upload";
      const valid = url === target.url + (method === "GET"
        ? "/info/refs?service=git-" + service + "-pack" : "/git-" + service + "-pack");
      if (github || !valid || (method !== "GET" && method !== "POST")) throw new Error("Unexpected Git endpoint.");
      const allowed = new Headers();
      for (const [key, value] of Object.entries(headers ?? {})) {
        if (/^(accept|content-type|git-protocol)$/i.test(key)) allowed.set(key, value);
      }
      const bytes: Uint8Array[] = [];
      let size = 0;
      if (body) for await (const part of body) {
        signal.throwIfAborted();
        if ((size += part.byteLength) > archiveLimit) throw new Error("Git push exceeds 512 MiB.");
        bytes.push(part);
      }
      // WebKit can omit Blob-backed POST bytes when intercepting a request.
      // Use the exact bytes with no content encoding or multipart framing.
      const payload = body ? new Uint8Array(size) : undefined;
      let offset = 0;
      if (payload) for (const part of bytes) {
        payload.set(part, offset);
        offset += part.byteLength;
      }
      const res = await send(url, method, allowed, payload);
      if (!res.ok) throw new Error("Git server returned HTTP " + res.status + ". Check the repository URL and access.");
      return { url, method, statusCode: res.status, statusMessage: res.statusText,
        headers: Object.fromEntries(res.headers.entries()), body: chunks(res) };
    },
  };

  async function api<T>(path: string, method = "GET", data?: unknown, optional = false): Promise<T> {
    const allowed = !path || path.startsWith("/git/") || (path === "/branches" && method === "GET") ||
      (path === "/contents/.gitignore" && method === "PUT" && action === "push");
    if (!github || !allowed || /[?#\\]|\.\./.test(path)) throw new Error("Unexpected GitHub endpoint.");
    const headers = new Headers({ Accept: "application/vnd.github+json" });
    if (data) headers.set("Content-Type", "application/json");
    const res = await send("https://api.github.com/repos/" + github + path, method, headers, data ? JSON.stringify(data) : undefined);
    if (optional && (res.status === 404 || (res.status === 409 && path.startsWith("/git/ref/heads/")))) return undefined as T;
    if (res.status === 404) throw new Error("GitHub could not find this repository or branch. Check access to private repositories.");
    if (res.status === 409) throw new Error("GitHub reported a conflict. Fetch the latest branch and check repository permissions.");
    if (res.status === 422) throw new Error("GitHub rejected this update. Check branch protection, fetch the latest changes and retry.");
    if (!res.ok) throw new Error("GitHub returned HTTP " + res.status + ".");
    const parts = [];
    for await (const part of chunks(res)) parts.push(part);
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as T;
  }
  return { http, api, github, signal, progress: access.progress,
    initialize: (branch: string) => access.confirmInitialization?.(target, branch) };
}

export type Connection = Awaited<ReturnType<typeof connect>>;
