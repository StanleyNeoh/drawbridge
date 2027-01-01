import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitServer } from "./git-server.fixture";

// GitHub Git Data API fixture backed by the real Git object database.
// The client must generate valid trees, parent IDs, modes and blob content.
export function githubServer(empty = false) {
  const server = gitServer();
  const { git, root } = server;
  if (!empty) {
    git("clone", "forest.git", "source");
    writeFileSync(join(root, "source", "Welcome.md"), "# Welcome\n");
    git("-C", "source", "add", ".");
    git("-C", "source", "commit", "-m", "Start");
    git("-C", "source", "push", "origin", "main");
  }
  const base = "https://api.github.com/repos/test/forest";
  const calls: string[] = [];
  function run(args: string[], input?: string | Buffer, env?: Record<string, string>) {
    return execFileSync("git", args, { cwd: join(root, "forest.git"), input, env: {
      ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", ...env,
    } });
  }
  const ref = (branch: string) => git("-C", "forest.git", "rev-parse", "refs/heads/" + branch);
  async function request(url: string, init: RequestInit) {
    if (url !== base && !url.startsWith(base + "/")) throw new Error("Unexpected GitHub destination.");
    if (new Headers(init.headers).get("authorization") !== "Bearer fake-credential" || init.credentials !== "omit" ||
      init.referrerPolicy !== "no-referrer" || init.redirect !== "error") throw new Error("Invalid request options.");
    const path = url.slice(base.length);
    const method = init.method;
    calls.push(method + " " + path);
    const data = init.body && JSON.parse(String(init.body));
    if (path === "") return Response.json({ default_branch: "main" });
    if (path === "/branches") {
      const names = git("-C", "forest.git", "branch", "--format=%(refname:short)");
      return Response.json(names ? names.split("\n").map(name => ({ name })) : []);
    }
    if (path === "/contents/.gitignore" && method === "PUT" && !data.sha) {
      const sha = run(["hash-object", "-w", "--stdin"], Buffer.from(data.content, "base64")).toString().trim();
      const tree = run(["mktree"], "100644 blob " + sha + "\t.gitignore\n").toString().trim();
      const commit = git("-C", "forest.git", "commit-tree", tree, "-m", data.message);
      run(["update-ref", "refs/heads/main", commit, "0".repeat(40)]);
      return Response.json({ commit: { sha: commit, parents: [] } }, { status: 201 });
    }
    if (path.startsWith("/git/ref/heads/") && method === "GET") {
      try { return Response.json({ object: { sha: ref(path.slice("/git/ref/heads/".length)) } }); }
      catch { return Response.json({}, { status: 404 }); }
    }
    const sha = path.split("/").at(-1)!;
    if (path.startsWith("/git/commits/") && method === "GET") {
      const [tree, parents, authorName, authorEmail, authorDate, name, email, date, message] =
        run(["show", "-s", "--format=%T%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B", sha]).toString().split("\0");
      return Response.json({ tree: { sha: tree }, parents: parents ? parents.split(" ").map(sha => ({ sha })) : [],
        author: { name: authorName, email: authorEmail, date: new Date(authorDate).toISOString() },
        committer: { name, email, date: new Date(date).toISOString() }, message: message.trimEnd() });
    }
    if (path.startsWith("/git/trees/") && method === "GET") {
      const tree = run(["ls-tree", "-z", sha]).toString().split("\0").filter(Boolean).map(entry => {
        const [meta, path] = entry.split("\t");
        const [mode, type, sha] = meta.split(" ");
        return { path, mode, type, sha };
      });
      return Response.json({ tree, truncated: false });
    }
    if (path.startsWith("/git/blobs/") && method === "GET") {
      return Response.json({ encoding: "base64", content: run(["cat-file", "blob", sha]).toString("base64") });
    }
    if (path === "/git/blobs" && method === "POST" && data.encoding === "base64") {
      return Response.json({ sha: run(["hash-object", "-w", "--stdin"], Buffer.from(data.content, "base64")).toString().trim() });
    }
    if (path === "/git/trees" && method === "POST") {
      const entries = data.tree.map((e: Record<string, string>) => e.mode + " " + e.type + " " + e.sha + "\t" + e.path + "\0").join("");
      return Response.json({ sha: run(["mktree", "-z"], entries).toString().trim() });
    }
    if (path === "/git/commits" && method === "POST") {
      const id = run(["commit-tree", data.tree, ...data.parents.flatMap((oid: string) => ["-p", oid])], data.message, {
        GIT_AUTHOR_NAME: data.author.name, GIT_AUTHOR_EMAIL: data.author.email, GIT_AUTHOR_DATE: data.author.date,
        GIT_COMMITTER_NAME: data.committer.name, GIT_COMMITTER_EMAIL: data.committer.email, GIT_COMMITTER_DATE: data.committer.date,
      });
      return Response.json({ sha: id.toString().trim() });
    }
    if (path === "/git/refs" && method === "POST") {
      run(["update-ref", data.ref, data.sha, "0".repeat(40)]);
      return Response.json({ object: { sha: data.sha } });
    }
    if (path.startsWith("/git/refs/heads/") && method === "PATCH" && data.force === false) {
      const name = path.slice("/git/refs/heads/".length);
      run(["merge-base", "--is-ancestor", ref(name), data.sha]);
      run(["update-ref", "refs/heads/" + name, data.sha]);
      return Response.json({ object: { sha: data.sha } });
    }
    return Response.json({}, { status: 400 });
  }
  return { ...server, calls, ref, request, url: "https://github.com/test/forest" };
}
