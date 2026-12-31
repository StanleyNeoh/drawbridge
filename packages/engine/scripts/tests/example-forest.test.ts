import { expect, test } from "bun:test";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConversationJobs } from "../../src/jobs/conversation-attempts";
import { WebResearchJobs } from "../../src/jobs/web-research";
import { MockModel } from "../../src/providers/mock/protocol/model";
import { pdfPageText } from "../../src/nodes/pdf/research";
import { projectForestDiscovery } from "../../src/research/discovery/projection";
import { ForestDiscovery } from "../../src/research/discovery/forest-discovery";
import { ForestStore } from "../../src/store/forest-store";
import { WebResearchRecords } from "../../src/store/web-research-records";

const require = createRequire(import.meta.url);
const { registerForestSessionHandlers } = require("../../src/host/ipc/forest-session.ts");
const { createForestSession } = require("../../src/host/services/forest-session.ts");

type ExampleSnapshot = Awaited<ReturnType<ForestStore["explorerSnapshot"]>> & { directory: string; sessionId: string };

async function setupExample({ packaged = false, bundled = false } = {}) {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "drawbridge-example-")));
  const appRoot = bundled ? resolve(import.meta.dir, "../..") : join(profile, "app");
  const seed = join(appRoot, packaged ? "examples" : "data/samples/forests", "reading-research");
  const target = join(profile, "examples", "reading-research");
  const legacy = join(profile, "Example forest");
  const sessions: ReturnType<typeof createForestSession>[] = [];
  const createSession = () => {
    const session = createForestSession({ profile, ForestStore, ConversationJobs, ForestDiscovery, WebResearchJobs, WebResearchRecords,
      model: { provider: new MockModel(0), webResearch: () => ({}) }, history: { recover: async () => {} }, onSwitch() {} });
    sessions.push(session);
    return session;
  };
  const session = createSession();
  const handlers = new Map<string, (sample?: "reading-research") => Promise<ExampleSnapshot>>();
  registerForestSessionHandlers({ handle: (name: string, fn: () => Promise<ExampleSnapshot>) => handlers.set(name, fn),
    bound: () => {}, session, profile, packaged, appRoot });
  const openEcology = handlers.get("example")!;
  return { seed, target, legacy, session, createSession, openEcology, open: () => openEcology("reading-research"), async cleanup() {
    await Promise.all(sessions.map(session => session.shutdown()));
    await rm(profile, { recursive: true, force: true });
  } };
}

test.each(["target", "legacy"] as const)("Open example leaves a locked Forest at the %s location untouched", async location => {
  const example = await setupExample();
  const folder = example[location];
  try {
    await mkdir(example.seed, { recursive: true });
    await writeFile(join(example.seed, "guide.md"), "starting guide");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "work.md"), "saved work");
    const owner = example.createSession();
    await owner.open(folder);

    await expect(example.open()).rejects.toThrow(/already open|Failed to listen/);
    expect(await readFile(join(folder, "work.md"), "utf8")).toBe("saved work");
    await expect(access(join(folder, "guide.md"))).rejects.toHaveProperty("code", "ENOENT");
  } finally {
    await example.cleanup();
  }
});

test("Open example seeds a fresh Forest before opening the Store and selects the guide first", async () => {
  const example = await setupExample({ bundled: true });
  try {
    const result = await example.open();
    expect(result.directory).toBe(example.target);
    const guide = result.forest.resources.find(resource => resource.relativePath === "Returning to a source.pdf");
    expect(guide).toBeDefined();
    expect(result.availableResourceIds[0]).toBe(guide!.resourceId);
    expect(result.forest.resources.some(resource => resource.relativePath === "Attention Is All You Need.pdf")).toBe(true);
  } finally {
    await example.cleanup();
  }
});

test("The default example is the tour paper with working Anchors and a connected, offline map", async () => {
  const example = await setupExample({ bundled: true });
  try {
    const snapshot = await example.openEcology();
    expect(snapshot.directory).toBe(join(example.target, "../Forest ecology"));
    expect(snapshot.warnings).toEqual([]);
    const paper = snapshot.forest.resources.find(file => file.relativePath === "Forest networks.pdf")!;
    const pdf = await readFile(join(snapshot.directory, paper.relativePath));
    expect(snapshot.availableResourceIds[0]).toBe(paper.resourceId);
    const { store } = example.session.current(snapshot.sessionId);
    const chat = await store.readChat(snapshot.chats[0].id);
    expect(chat.label).toBe("Mycorrhizae");
    const anchor = chat.reference?.anchor;
    if (anchor?.kind !== "pdf-text") throw new Error("Expected an anchored PDF example");
    const page = await pdfPageText(pdf, anchor.pageIndex);
    expect(anchor.revision).toBe(paper.revision);
    expect(page.slice(anchor.text.from, anchor.text.to)).toBe("A single fungus can link the roots of several trees.");
    expect(chat.turns[0].attempt.status).toBe("completed");
    expect(chat.turns[0].attempt.requests).toBeUndefined();
    expect(snapshot.notes.find(note => note.title === "Field notes.md")?.anchor).toEqual(anchor);
    const { nodes, edges } = projectForestDiscovery(snapshot).graph([]);
    expect(nodes.every(node => !node.unavailable)).toBe(true);
    expect(edges).toHaveLength(nodes.length - 1);
    const titles = new Map(nodes.map(node => [node.id, node.label.split("/").at(-1)]));
    const branches = (source: string) => edges.filter(edge => edge.source === source).map(edge => titles.get(edge.target)).sort();
    expect(branches(paper.resourceId)).toEqual(["Field notes.md", "Mycorrhizae", "Root systems.png", "Soil carbon.pdf"]);
    expect(branches(snapshot.images.find(image => image.relativePath === "Root systems.png")!.id)).toContain("Seedlings.md");
    expect(await readFile(join(snapshot.directory, "Seedlings.md"), "utf8")).toContain("# Seedlings");
    if (process.env.DRAWBRIDGE_TOUR_DIR) {
      const website = resolve(process.env.DRAWBRIDGE_TOUR_DIR);
      expect(pdf.equals(await readFile(join(website, "public/Forest-networks.pdf")))).toBe(true);
      const tourPage = await readFile(join(website, "components/tour/workspace.tsx"), "utf8");
      expect(tourPage).toContain(anchor.text.quote);
      expect(tourPage).toContain(chat.turns[0].question.text);
      const attempt = chat.turns[0].attempt;
      if (attempt.status === "completed") expect(tourPage).toContain(attempt.answer.text);
      type Point = { item?: string; title?: string; parent?: number };
      const tour = await import(pathToFileURL(join(website, "components/tour/graph-data.ts")).href);
      const points: Point[] = tour.nodes;
      const names = points.map(node => node.title ?? node.item);
      const file = (id: string) => titles.get(id)!.replace(/\.(pdf|md|png)$/i, "");
      expect(names.toSorted()).toEqual(nodes.map(node => file(node.id)).sort());
      const links = points.flatMap(({ parent }, i) => parent === undefined ? [] : [names[parent] + " → " + names[i]]);
      expect(links.sort()).toEqual(edges.map(edge => file(edge.source) + " → " + file(edge.target)).sort());
    }
    await example.open();
    expect((await example.openEcology()).forest.id).toBe(snapshot.forest.id);
  } finally { await example.cleanup(); }
});

test("Opening the tour example respects the lock and never overlays existing research", async () => {
  const example = await setupExample({ bundled: true });
  const root = join(example.target, "../Forest ecology");
  try {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "Personal.md"), "# Keep this");
    const owner = example.createSession();
    const existing = await owner.open(root);
    await expect(example.openEcology()).rejects.toThrow(/already open|Failed to listen/);
    await owner.shutdown();
    const opened = await example.openEcology();
    expect(opened.forest.id).toBe(existing.forest.id);
    expect(opened.forest.resources.map(file => String(file.relativePath))).toEqual(["Personal.md"]);
    expect(await readFile(join(root, "Personal.md"), "utf8")).toBe("# Keep this");
  } finally { await example.cleanup(); }
});

test("Open example uses the packaged seeds in a packaged app", async () => {
  const example = await setupExample({ packaged: true });
  try {
    await mkdir(example.seed, { recursive: true });
    await writeFile(join(example.seed, "guide.md"), "packaged guide");
    const result = await example.open();
    expect(result.directory).toBe(example.target);
    expect(await readFile(join(example.target, "guide.md"), "utf8")).toBe("packaged guide");
  } finally {
    await example.cleanup();
  }
});

test("Open example uses the older Forest in place until the current location exists", async () => {
  const example = await setupExample();
  try {
    await mkdir(example.seed, { recursive: true });
    await writeFile(join(example.seed, "guide.md"), "starting guide");
    await mkdir(example.legacy);
    await writeFile(join(example.legacy, "guide.md"), "older edits");

    expect((await example.open()).directory).toBe(example.legacy);
    expect(await readFile(join(example.legacy, "guide.md"), "utf8")).toBe("older edits");
    await expect(access(example.target)).rejects.toHaveProperty("code", "ENOENT");

    await mkdir(example.target, { recursive: true });
    await writeFile(join(example.target, "guide.md"), "current edits");
    expect((await example.open()).directory).toBe(example.target);
    expect(await readFile(join(example.target, "guide.md"), "utf8")).toBe("current edits");
    expect(await readFile(join(example.legacy, "guide.md"), "utf8")).toBe("older edits");
  } finally {
    await example.cleanup();
  }
});

test("Open example reuses the host's open Store without adding missing seeds", async () => {
  const example = await setupExample();
  try {
    await mkdir(example.seed, { recursive: true });
    await writeFile(join(example.seed, "guide.md"), "starting guide");
    await mkdir(example.target, { recursive: true });
    const opened = await example.session.open(example.target);
    const { store } = example.session.current(opened.sessionId);

    const reopened = await example.open();
    expect(example.session.current(reopened.sessionId).store).toBe(store);
    await expect(access(join(example.target, "guide.md"))).rejects.toHaveProperty("code", "ENOENT");
  } finally {
    await example.cleanup();
  }
});

test("A host can open the example after another host's preparation fails", async () => {
  const example = await setupExample();
  try {
    await expect(example.open()).rejects.toHaveProperty("code", "ENOENT");
    const otherHost = example.createSession();
    const opened = await otherHost.open(example.target);
    expect(opened.directory).toBe(example.target);
  } finally {
    await example.cleanup();
  }
});
