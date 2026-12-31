import "fake-indexeddb/auto";
import { expect, spyOn, test } from "bun:test";
import type { Connection, Profile, Project } from "../../../cloud/src/index";
import { storageLabel, workspaceLabel } from "../shared/workspace-location";
import { unpackLibrary, type Tree } from "./archives";
import { cloneFiles } from "./cloud-library";
import { database } from "./database";
import { cloneName } from "./library";
import * as files from "./files";
import { located, remoteForest, RemoteForest, workspaceLocation } from "./remote-forest";
import { getEntry, initializeForest, reload } from "./volume";

const connection: Connection = { id: "personal", kind: "s3", label: "Research", writable: true };
const profile = { account: { id: "owner" }, uploadLimit: 1024 * 1024 } as Profile;
const project: Project = {
  id: "project", title: "Research", revision: 1, bytes: 128, updatedAt: 0,
  location: { kind: "remote", provider: "s3", connectionId: connection.id },
};
const manifest = ".meta/forest.json";
function contents(): Tree {
  return new Map([
    [manifest, new Blob([JSON.stringify({ version: 2, id: crypto.randomUUID(), children: [{ id: "branch" }] })])],
    [".meta/forest.bak", new Blob(["previous"])],
    ["Notes.md", new Blob(["one"])],
  ]);
}

test("remote projects require a matching explicit location and write policy", () => {
  expect(workspaceLocation("/mounts/disk/Notes")).toEqual({ kind: "local" });
  expect(workspaceLocation("/libraries/old/Notes")).toEqual({ kind: "local" });
  const { location, ...incomplete } = project;
  expect(() => located(incomplete as Project, connection)).toThrow("storage connection");
  expect(() => located(project, { ...connection, writable: undefined } as unknown as Connection)).toThrow("storage connection");
  for (const [kind, name] of [["hosted", "Drawbridge Cloud"], ["s3", "Personal S3"], ["drive", "Google Drive"]] as const) {
    const destination: Connection = kind === "hosted" ? { ...connection, kind, usedBytes: 0, limitBytes: null } : { ...connection, kind };
    const result = located({ ...project, location: { ...location, provider: kind } }, destination);
    expect(result.location).toEqual({ kind: "remote", connectionId: connection.id, provider: kind });
    expect(workspaceLabel(result.location)).toBe(name);
  }
  expect(() => located(project, undefined)).toThrow("storage connection");
  expect(() => located(project, { ...connection, kind: "hosted", usedBytes: 0, limitBytes: null })).toThrow("storage connection");
  expect(() => located({ ...project, location: { ...location, connectionId: "other" } }, connection)).toThrow("storage connection");
});

test("each hosted destination has an independent write flag and a recognizable label", () => {
  const lab: Connection = { id: "lab", label: "Lab", kind: "hosted", writable: false, usedBytes: 0, limitBytes: null };
  expect(located({ ...project, location: { ...project.location, provider: "hosted", connectionId: lab.id } }, lab).location.connectionId).toBe(lab.id);
  expect(storageLabel(lab)).toBe("Drawbridge Cloud · Lab");
  expect(storageLabel(connection)).toBe("Personal S3 · Research");
});

test("clone names are distinct in their destination and respect the Forest title limit", () => {
  expect(cloneName("Field notes", [])).toBe("Field notes");
  expect(cloneName("Field notes", ["FIELD NOTES", "Field notes (2)"])).toBe("Field notes (3)");
  const long = "A".repeat(155) + "🌱PDF";
  expect(cloneName(long, [long])).toBe("A".repeat(155) + " (2)");
});

test("cloning replaces the Forest identity and backup, preserving relationships and source files", async () => {
  const source = contents();
  const copy = await cloneFiles(source);
  const original = JSON.parse(await source.get(manifest)!.text());
  const cloned = JSON.parse(await copy.get(manifest)!.text());
  expect(cloned.id).not.toBe(original.id);
  expect(cloned).toEqual({ ...original, id: cloned.id });
  expect(await copy.get(".meta/forest.bak")!.text()).toBe(await copy.get(manifest)!.text());
  expect(await source.get(".meta/forest.bak")!.text()).toBe("previous");
  expect(copy.get("Notes.md")).toBe(source.get("Notes.md"));
  source.set(manifest, new Blob([JSON.stringify({ ...original, version: 1 })]));
  await expect(cloneFiles(source)).rejects.toThrow("Unsupported forest manifest version");
  source.set(manifest, new Blob([JSON.stringify(original)]));
  source.set(".meta/write-forest.pending.json", new Blob(["{}"]));
  await expect(cloneFiles(source)).rejects.toThrow("Finish saving");
});

test("a remote volume and its sidecars never enter the device library, during initialization", async () => {
  await reload();
  const session = new RemoteForest(profile, connection, project, contents());
  const root = session.root;
  try {
    await initializeForest(root, async () => {
      await files.writeFile(root + "/initialized", "ready");
      await files.mkdir(root + "/.meta/provider-traffic");
    });
    session.activate();
    expect(workspaceLocation(root)).toEqual(project.location);
    await files.writeFile(root + "/.meta/provider-traffic/request", "private");
    await files.writeFile(root.slice(0, root.lastIndexOf("/")) + "/layout", "preferences");
    expect(session.dirty).toBe(false);
    await files.writeFile(root + "/Notes.md", "edited");
    expect(session.dirty).toBe(true);
    expect((await (await database()).getAllKeys("entries")).some(key => key.startsWith("/remote/"))).toBe(false);
  } finally { session.close(); }
  expect(remoteForest(root)).toBeUndefined();
  expect(() => getEntry(root)).toThrow("Missing");
  expect(() => workspaceLocation(root)).toThrow("Reopen");
});

test("concurrent flushes serialize edits during an upload and pin the owner and revision", async () => {
  await reload();
  const session = new RemoteForest(profile, connection, project, contents());
  const first = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const requests: Request[] = [];
  const send = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (...args: Parameters<typeof fetch>) => {
    requests.push(new Request(...args));
    if (requests.length === 1) {
      first.resolve();
      await release.promise;
    }
    return Response.json({ ...project, revision: requests.length + 1 });
  }, { preconnect: fetch.preconnect }));
  try {
    session.activate();
    await files.mkdir(session.root + "/.meta/provider-traffic");
    await files.writeFile(session.root + "/.meta/provider-traffic/request", "private");
    await files.writeFile(session.root + "/Notes.md", "two");
    const saving = session.flush();
    await first.promise;
    await files.writeFile(session.root + "/Notes.md", "three");
    const next = session.flush();
    expect(session.status).toBe("Saving…");
    expect(requests).toHaveLength(1);
    release.resolve();
    await Promise.all([saving, next]);
    expect(session.status).toBe("Saved");
    expect(session.project.revision).toBe(3);
    expect(requests).toHaveLength(2);
    for (const [i, request] of requests.entries()) {
      expect(request.method).toBe("PUT");
      expect(new URL(request.url).pathname).toBe("/api/projects/project");
      expect(request.headers.get("X-Drawbridge-Account")).toBe("owner");
      expect(request.headers.get("If-Match")).toBe('"' + (i + 1) + '"');
      const zip = await unpackLibrary(await request.blob());
      expect(await zip.get("Notes.md")!.text()).toBe(i === 0 ? "two" : "three");
      expect([...zip.keys()].some(name => name.startsWith(".meta/provider-traffic"))).toBe(false);
    }
  } finally {
    release.resolve();
    session.close();
    send.mockRestore();
  }
});

test("a failed remote save retains the edit for retry and cannot rebind its location", async () => {
  await reload();
  const session = new RemoteForest(profile, connection, project, contents());
  const send = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Try again" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...project, revision: 2, location: { ...project.location, connectionId: "other" } }))
    .mockResolvedValueOnce(Response.json({ ...project, revision: 2 }));
  try {
    session.activate();
    await files.writeFile(session.root + "/Notes.md", "offline");
    await expect(session.flush()).rejects.toThrow("Try again");
    expect(session.status).toBe("Save failed");
    expect(session.dirty).toBe(true);
    expect(await files.readFile(session.root + "/Notes.md", "utf8")).toBe("offline");
    await expect(session.flush()).rejects.toThrow("storage connection");
    expect(session.project).toEqual(project);
    await session.flush();
    expect(session.dirty).toBe(false);
    expect(session.project.revision).toBe(2);
    expect(session.status).toBe("Saved");
  } finally {
    session.close();
    send.mockRestore();
  }
});
