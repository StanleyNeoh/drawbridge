import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultSettings } from "../../src/store/records";
import { gitWorkspace } from "../../src/platform/git/filesystem";
import { commit, diff, initialize, log, resolve, stage, status } from "../../src/platform/git/repository";
import { addRemote, clone, sync } from "../../src/platform/git/sync";
import { execute } from "../../src/platform/git/commands";
import { connect, destination, type Access } from "../../src/platform/git/transport";
import { githubServer } from "./github.fixture";
import { gitServer } from "./git-server.fixture";

const forestId = crypto.randomUUID();
const recordId = (n: number) => "4c1f20bf-d2c0-483c-8d13-0c59a50d5c0" + n;
const manifest = (ids: number[] = []) => new Blob([JSON.stringify({ version: 2, id: forestId, settings: defaultSettings(),
  resources: ids.map(id => ({ kind: "markdown", resourceId: recordId(id) })), trees: [] })]);
const record = (id: number, relativePath: string) => new Blob([JSON.stringify({ version: 1, relativePath,
  revision: "sha256:" + "a".repeat(64), kind: "markdown", resourceId: recordId(id) })]);
const recordPath = (id: number) => ".meta/markdown/" + recordId(id) + ".json";

test("the Forest index, packfiles, commits and fast-forwards interoperate with Git", async () => {
  const server = gitServer();
  const access = { authorize: async () => ({ username: "", token: "" }), signal: new AbortController().signal, request: server.request };
  try {
    const repo = gitWorkspace(new Map([
      ["File.md", new Blob(["first"])], ["Folder", undefined], ["Folder/test.pdf", new Blob([new Uint8Array([0, 1, 128, 255])])],
      [".meta", undefined], [".meta/forest.json", manifest()], [".meta/provider-traffic", undefined], [".meta/provider-traffic/private.json", new Blob(["secret"])],
      [".meta/delete-folder.tmp", undefined], [".meta/delete-folder.tmp/Old.md", new Blob(["deleted"])],
      [".meta/forest.bak", new Blob(["backup"])], [".env", new Blob(["secret"])],
    ]));
    await initialize(repo);
    expect(await status(repo, true)).toBe("?? .meta/forest.json\n?? File.md\n?? Folder/test.pdf");
    expect(await stage(repo, [""])).toBe("3 paths staged.");
    expect(await diff(repo, true, [])).toContain("+first");
    await stage(repo, ["File.md"], true);
    expect(await status(repo, true)).toContain("?? File.md");
    await stage(repo, ["File.md"]);
    await commit(repo, "Start");
    const head = await resolve(repo);
    expect(await status(repo, true)).toBe("");
    await addRemote(repo, "origin", server.url);
    await sync(repo, access, "push", ["-u", "origin", "main"]);
    expect(server.git("-C", "forest.git", "rev-parse", "main")).toBe(head!);
    expect(server.git("-C", "forest.git", "ls-tree", "-r", "--name-only", "main")).toBe(".meta/forest.json\nFile.md\nFolder/test.pdf");

    const other = gitWorkspace((await clone(server.url, access)).files);
    expect(await resolve(other)).toBe(head);
    expect(await status(other, true)).toBe("");
    expect(await other.files.get("File.md")!.text()).toBe("first");
    expect([...new Uint8Array(await other.files.get("Folder/test.pdf")!.arrayBuffer())]).toEqual([0,1,128,255]);

    const next = gitWorkspace(new Map([...other.files, ["File.md", new Blob(["other"])]]));
    expect(await diff(next, false, [])).toContain("-first");
    await stage(next, [""]);
    expect((await execute(next.files, "", "git diff HEAD", access)).text).toContain("+other");
    expect((await execute(next.files, "", "git diff --staged HEAD", access)).text).toContain("+other");
    await commit(next, "Second");
    await sync(next, access, "push", []);
    await sync(repo, access, "fetch", []);
    expect(await repo.files.get("File.md")!.text()).toBe("first");
    expect(await log(repo, 2, true, "origin/main")).toContain("Second");
    expect(await status(repo, false)).toContain("Behind origin/main");
    const inspect = await execute(repo.files, "", "git switch -c review origin/main", access);
    expect((await execute(inspect.files!, "", "git status", access)).text).toContain("Up to date with origin/main.");
    expect((await execute(inspect.files!, "", "git pull", access)).text).toContain("Already up to date.");
    await expect(execute(inspect.files!, "", "git push", access)).rejects.toThrow("different name");
    const review = (command: string) => execute(repo.files, "", command, access).then(result => result.text);
    expect(await review("git diff HEAD origin/main")).toContain("+other");
    expect(await review("git diff --name-only HEAD..origin/main")).toBe("File.md");
    expect(await review("git diff origin/main -- File.md")).toContain("+first");
    expect(await review("git show origin/main")).toContain("-first");
    expect(await review("git show HEAD")).toContain("+first");
    expect(await review("git diff HEAD -- File.md")).toBe("No differences.");
    await sync(repo, access, "pull", ["--ff-only"]);
    expect(await repo.files.get("File.md")!.text()).toBe("other");

    for (const [name, file] of next.files) {
      const target = join(server.root, "checkout", name);
      mkdirSync(file ? dirname(target) : target, { recursive: true });
      if (file) writeFileSync(target, new Uint8Array(await file.arrayBuffer()));
    }
    server.git("-C", "checkout", "fsck", "--full");
    expect(server.git("-C", "checkout", "status", "--porcelain")).toBe("");
    expect(server.git("-C", "checkout", "log", "--format=%s")).toBe("Second\nStart");
  } finally { server.close(); }
});

test("GitHub clones full history, pushes binary updates and branches, fetches and rejects divergence", async () => {
  const server = githubServer();
  try {
    const access: Access = { signal: new AbortController().signal, request: server.request,
      authorize: async () => ({ username: "", token: "fake-credential" }) };
    const first = await clone(server.url, access);
    expect(first.name).toBe("forest");
    expect(first.branch).toBe("main");
    expect(await first.files.get("Welcome.md")!.text()).toBe("# Welcome\n");
    const start = await resolve(gitWorkspace(first.files));
    expect(start).toBe(server.ref("main"));
    const files = new Map(first.files);
    files.set("References", undefined);
    files.set("References/scan.pdf", new Blob([new Uint8Array([0, 255, 1])]));
    const repo = gitWorkspace(files);
    await stage(repo, [""]);
    await commit(repo, "Add scan");
    await sync(repo, access, "push", ["origin", "main"]);
    expect(await resolve(repo)).toBe(server.ref("main"));
    expect(server.calls.filter(call => call === "POST /git/blobs")).toHaveLength(1);
    const second = gitWorkspace(first.files);
    await sync(second, access, "fetch", []);
    expect(await resolve(second)).toBe(start);
    expect(await resolve(second, "origin/main")).toBe(server.ref("main"));
    await sync(second, access, "pull", []);
    expect(await resolve(second)).toBe(server.ref("main"));
    const fresh = await clone(server.url + ".git", access);
    expect([...new Uint8Array(await fresh.files.get("References/scan.pdf")!.arrayBuffer())]).toEqual([0,255,1]);
    expect(await status(gitWorkspace(fresh.files), true)).toBe("");
    const branch = await execute(fresh.files, "", "git switch -c topic/review", access);
    const published = await execute(branch.files!, "", "git push -u origin topic/review", access);
    expect(server.ref("topic/review")).toBe(server.ref("main"));
    expect(published.text).toContain("origin/topic/review");
    const conflict = gitWorkspace(new Map([...first.files, ["Welcome.md", new Blob(["local"])]]));
    await stage(conflict, [""]);
    await commit(conflict, "Concurrent");
    await expect(sync(conflict, access, "push", [])).rejects.toThrow("missing locally");
    await expect(sync(conflict, access, "pull", [])).rejects.toThrow("diverged");
    expect(await conflict.files.get("Welcome.md")!.text()).toBe("local");
    expect(server.ref("main")).toBe(server.ref("topic/review"));
    server.git("-C", "forest.git", "fsck", "--full");
    for (const [path, blob] of published.files!) if (blob && !path.startsWith(".git/objects/")) {
      expect(await blob.text()).not.toContain("fake-credential");
    }
  } finally { server.close(); }
});

test("terminal parses quoted paths, keeps a strict Forest boundary and authenticates only exact Git endpoints", async () => {
  const files = new Map([["Notes", undefined], ["Notes/file a.md", new Blob(["One\nTwo\n"])],
    [".env", new Blob(["sensitive"])], ["binary", new Blob([new Uint8Array([0,1])])]]);
  const calls: string[] = [];
  const access: Access = { signal: new AbortController().signal, request: async url => { calls.push(url); return new Response(); },
    authorize: async () => ({ username: "git", token: "private" }) };
  const run = (input: string) => execute(files, "", input, access);
  expect((await run('cat "Notes/file a.md"')).text).toBe("One\nTwo\n");
  expect((await run("grep -irn two .")).text).toBe("Notes/file a.md:2:Two");
  expect((await run("find . -name '*.md'")).text).toBe("/Notes/file a.md");
  expect((await run("tree -a")).text).not.toContain(".env");
  await expect(run("cat binary")).rejects.toThrow("UTF-8");
  for (const input of ["cd ../../another", "cat .env", "cat .git/config", "cat /.git/HEAD", "sh -c ls", "ls; cd /", "pwd | sh",
    "git clone https://token@server.test/repo", "git clone file:///tmp/a", "git clone http://server.test/a", "git clone https://host/a?key=test"]) {
    await expect(run(input)).rejects.toThrow();
  }
  const endpoint = destination("https://git.example.test/forest.git");
  const { http } = await connect(endpoint, access, "fetch");
  for (const url of ["https://other.example/forest.git/git-upload-pack", endpoint.url + "/other", endpoint.url + "/info/refs?service=unexpected"]) {
    await expect(http.request({ url })).rejects.toThrow("Unexpected Git endpoint");
  }
  expect(calls).toEqual([]);
  await http.request({ url: endpoint.url + "/info/refs?service=git-upload-pack" });
  expect(calls).toHaveLength(1);
});

test("merge preserves separate additions, exposes conflicts for review and never corrupts binary content", async () => {
  const access: Access = { signal: new AbortController().signal, authorize: async () => { throw new Error("Offline"); } };
  let files = new Map<string, Blob | undefined>([["Base.pdf", new Blob(["base"])], [".meta", undefined], [".meta/forest.json", manifest([])]]);
  async function run(input: string) {
    const result = await execute(files, "", input, access);
    if (result.files) files = result.files;
    return result.text;
  }
  await run("git init");
  await run("git add .");
  await run("git commit -m Start");
  await run("git switch -c topic");
  files.set("A.md", new Blob(["topic"]));
  files.set("Base.pdf", new Blob([new Uint8Array([0, 1, 255])]));
  files.set(".meta/markdown", undefined);
  files.set(recordPath(1), record(1, "A.md"));
  files.set(".meta/forest.json", manifest([1]));
  await run("git add .");
  await run("git commit -m A");
  await run("git switch main");
  expect(files.has("A.md")).toBe(false);
  files.set("B.md", new Blob(["main"]));
  files.set("Base.pdf", new Blob([new Uint8Array([2, 0, 254])]));
  files.set(recordPath(2), record(2, "B.md"));
  files.set(".meta/forest.json", manifest([2]));
  await run("git add .");
  await run("git commit -m B");
  const before = await resolve(gitWorkspace(files));
  await expect(run("git merge topic")).rejects.toThrow("Base.pdf");
  expect(await resolve(gitWorkspace(files))).toBe(before);
  expect(await run("git show topic:A.md")).toBe("topic");
  await run("git merge -X theirs topic");
  expect(await run("git status -s")).toBe("");
  expect(await run("cat A.md")).toBe("topic");
  expect(await run("cat B.md")).toBe("main");
  expect(JSON.parse((await run("cat .meta/forest.json"))).resources).toHaveLength(2);
  expect([...new Uint8Array(await files.get("Base.pdf")!.arrayBuffer())]).toEqual([0, 1, 255]);
  await run("git switch topic");
  await run("git merge --ff-only main");
  expect(await run("cat B.md")).toBe("main");
  files.set("A.md", new Blob(["local unsaved"]));
  await expect(run("git switch main")).rejects.toThrow("uncommitted changes");
  expect(await run("cat A.md")).toBe("local unsaved");
});

test("an empty GitHub repository needs separate approval and keeps the original local commit", async () => {
  const server = githubServer(true);
  try {
    let confirmed = false;
    const access: Access = { signal: new AbortController().signal, request: server.request,
      authorize: async () => ({ username: "", token: "fake-credential" }),
      confirmInitialization: async () => confirmed };
    const repo = gitWorkspace((await clone(server.url, access)).files);
    expect(await resolve(repo)).toBeUndefined();
    const files = new Map(repo.files);
    files.set("Note.md", new Blob(["Hello"]));
    const local = gitWorkspace(files);
    await stage(local, [""]);
    await commit(local, "Note");
    const original = await resolve(local);
    await expect(sync(local, access, "push", [])).rejects.toThrow("canceled");
    expect(server.calls.every(call => call.startsWith("GET"))).toBe(true);
    expect(await resolve(local)).toBe(original);
    confirmed = true;
    await sync(local, access, "push", []);
    expect(await resolve(local)).toBe(server.ref("main"));
    expect(server.git("-C", "forest.git", "rev-parse", "main^1")).toBe(original!);
    expect(server.git("-C", "forest.git", "ls-tree", "-r", "--name-only", "main")).toBe("Note.md");
    expect(await status(local, true)).toBe("");
    expect(await (await clone(server.url, access)).files.get("Note.md")!.text()).toBe("Hello");
    expect(server.calls.filter(call => call.startsWith("PUT"))).toHaveLength(1);
  } finally { server.close(); }
});

test("joining an initialized remote is explicit, keeps both histories and refuses a different Forest", async () => {
  const server = githubServer();
  try {
    const access: Access = { signal: new AbortController().signal, request: server.request,
      authorize: async () => ({ username: "", token: "fake-credential" }) };
    const original = server.ref("main");
    let files = new Map<string, Blob | undefined>([
      [".meta", undefined], [".meta/forest.json", manifest()], ["Notes.md", new Blob(["Mine"])],
    ]);
    async function run(input: string) {
      const result = await execute(files, "", input, access);
      if (result.files) files = result.files;
      return result.text;
    }
    await run("git init");
    await run("git add .");
    await run("git commit -m Local");
    const local = await resolve(gitWorkspace(files));
    await run("git remote add origin " + server.url);
    await run("git fetch origin main");
    await expect(run("git merge origin/main")).rejects.toThrow("unrelated");
    expect(files.has("Welcome.md")).toBe(false);

    server.git("-C", "source", "switch", "-c", "separate");
    mkdirSync(join(server.root, "source", ".meta"));
    writeFileSync(join(server.root, "source", ".meta", "forest.json"), JSON.stringify({
      ...JSON.parse(await manifest().text()), id: crypto.randomUUID(),
    }));
    server.git("-C", "source", "add", ".");
    server.git("-C", "source", "commit", "-m", "Different Forest");
    server.git("-C", "source", "push", "origin", "separate");
    await run("git fetch origin separate");
    await expect(run("git merge --allow-unrelated-histories -X ours origin/separate")).rejects.toThrow("different Forests");
    expect(await resolve(gitWorkspace(files))).toBe(local);

    await run("git merge --allow-unrelated-histories origin/main");
    expect(await run("cat Notes.md")).toBe("Mine");
    expect(await run("cat Welcome.md")).toBe("# Welcome\n");
    await run("git push -u origin main");
    expect(server.git("-C", "forest.git", "rev-parse", "main^1")).toBe(local!);
    expect(server.git("-C", "forest.git", "rev-parse", "main^2")).toBe(original);
    expect(await run("git status -s")).toBe("");
    server.git("-C", "forest.git", "fsck", "--full");
  } finally { server.close(); }
});

test("incomplete resource records stop sharing before any authorization or network request", async () => {
  const repo = gitWorkspace(new Map([[".meta", undefined], [".meta/forest.json", manifest([1])],
    [".meta/file-backups", undefined], [".meta/file-backups/markdown-" + recordId(1) + ".bak", record(1, "Stale.md")]]));
  await initialize(repo);
  await addRemote(repo, "origin", "https://github.com/test/forest");
  await stage(repo, [""]);
  await commit(repo, "Partial");
  const access: Access = { signal: new AbortController().signal, authorize: async () => { throw new Error("Unexpected prompt"); } };
  await expect(sync(repo, access, "push", [])).rejects.toThrow("Missing from the Git commit");
});

test("GitHub maps a normalized browser commit back to its original parent on push", async () => {
  const server = githubServer();
  try {
    server.git("-C", "source", "commit", "--allow-empty", "--date=2026-08-17T08:00:00+05:30", "-m", "Another timezone");
    server.git("-C", "source", "push", "origin", "main");
    const remote = server.ref("main");
    const access: Access = { signal: new AbortController().signal, request: server.request,
      authorize: async () => ({ username: "", token: "fake-credential" }) };
    const copy = await clone(server.url, access);
    const local = await resolve(gitWorkspace(copy.files));
    expect(local).not.toBe(remote);
    const repo = gitWorkspace(new Map([...copy.files, ["Welcome.md", new Blob(["Another draft"])]]));
    await stage(repo, [""]);
    await commit(repo, "Write draft");
    const draft = await resolve(repo);
    await sync(repo, access, "push", []);
    expect(server.git("-C", "forest.git", "rev-parse", "main^1")).toBe(remote);
    const reopened = gitWorkspace(repo.files);
    expect(await sync(reopened, access, "pull", [])).toContain("Already up to date");
    expect(await resolve(reopened)).toBe(draft);
    expect(await resolve(gitWorkspace((await clone(server.url, access)).files))).toBe(draft);
  } finally { server.close(); }
});

test("native GitHub sync uses Git packs and preserves the exact remote commit", async () => {
  const server = gitServer();
  try {
    server.git("clone", "forest.git", "first");
    writeFileSync(join(server.root, "first", "Intro.md"), "Test");
    server.git("-C", "first", "add", "Intro.md");
    server.git("-C", "first", "commit", "--date=2026-08-17T08:00:00+05:30", "-m", "Work");
    server.git("-C", "first", "push", "origin", "main");
    const url = "https://github.com/test/forest.git";
    const access: Access = {
      native: true, signal: new AbortController().signal,
      authorize: async () => ({ username: "", token: "test-token" }),
      request: async (target, options) => {
        expect(target.startsWith(url + "/")).toBe(true);
        expect(new Headers(options.headers).get("authorization")).toBe("Basic " + Buffer.from("x-access-token:test-token").toString("base64"));
        return server.request(server.url + target.slice(url.length), options);
      },
    };
    const copy = await clone(url, access);
    expect(await resolve(gitWorkspace(copy.files))).toBe(server.git("-C", "forest.git", "rev-parse", "main"));
    const repo = gitWorkspace(new Map([...copy.files, ["More.md", new Blob(["New"])]]));
    await stage(repo, [""]);
    await commit(repo, "More");
    await sync(repo, access, "push", []);
    expect(server.git("-C", "forest.git", "rev-parse", "main")).toBe((await resolve(repo))!);
    server.git("-C", "forest.git", "fsck", "--full");
  } finally { server.close(); }
});
