import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Serve real smart HTTP pack requests in-process. No Git server, user Git
// config, external network or published repository is needed for this test.
export function gitServer() {
  const root = mkdtempSync(join(tmpdir(), "drawbridge-git-"));
  const env = { ...process.env, TZ: "UTC", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.test" };
  function git(...args: string[]) { return execFileSync("git", args, { cwd: root, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim(); }
  git("init", "--bare", "--initial-branch=main", "forest.git");
  git("-C", "forest.git", "config", "http.receivepack", "true");
  const url = "https://git.example.test/forest.git";
  async function request(input: string, init: RequestInit) {
    const address = new URL(input);
    if (!input.startsWith(url + "/")) throw new Error("Unexpected target");
    const body = Buffer.from(await new Response(init.body).arrayBuffer());
    const data = execFileSync("git", ["http-backend"], {
      cwd: root, input: body, maxBuffer: 8 * 1024 * 1024,
      env: { ...env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: address.pathname,
        REQUEST_METHOD: init.method, REMOTE_USER: "tester", QUERY_STRING: address.search.slice(1),
        CONTENT_TYPE: new Headers(init.headers).get("content-type") ?? "", CONTENT_LENGTH: String(body.length) },
    });
    const index = data.indexOf("\r\n\r\n");
    const headers = new Headers();
    for (const line of data.subarray(0, index).toString().split("\r\n")) {
      const separator = line.indexOf(":");
      headers.set(line.slice(0, separator), line.slice(separator + 1).trim());
    }
    return new Response(data.subarray(index + 4), { headers, status: Number(headers.get("status")?.split(" ")[0] || 200) });
  }
  return { root, git, url, request, close() { rmSync(root, { recursive: true, force: true }); } };
}
