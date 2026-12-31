import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseImageRecord } from "../shared/image-records";
import { ForestStore } from "./forest-store";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XOWQAAAAASUVORK5CYII=", "base64");
const revision = "sha256:" + createHash("sha256").update(png).digest("hex");

test("stores immutable managed bytes separately from their metadata and rebuilds the shared image index", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-managed-image-"));
  try {
    const store = await ForestStore.open(root);
    const id = randomUUID();
    const relativePath = `.meta/image-store/${id}.png`;
    const metaPath = `.meta/images/${id}.json`;
    const sourceId = randomUUID();
    const region = { x: 0.1, y: 0.2, width: 0.4, height: 0.3 };
    const anchor = {
      version: 1, kind: "pdf-region", source: { kind: "pdf", resourceId: sourceId, relativePath: "paper.pdf" },
      revision, screenshotId: id, pageIndex: 2, region,
    };
    await expect(store.saveScreenshot(randomUUID(), png, anchor)).rejects.toThrow("does not match its source region");
    await store.saveScreenshot(id, png, anchor);
    expect(await readFile(join(root, relativePath))).toEqual(png);
    expect(JSON.parse(await readFile(join(root, metaPath), "utf8"))).toEqual({
      version: 1, id, kind: "image", storage: "managed", mediaType: "image/png", relativePath, revision,
      provenance: { kind: "pdf-region", sourceId, sourceRevision: revision, pageIndex: 2, region },
    });
    await store.saveScreenshot(id, png);
    await expect(store.saveScreenshot(id, Buffer.concat([png, Buffer.of(1)]))).rejects.toThrow("different image content");
    await expect(store.readScreenshot("../external")).rejects.toThrow("canonical UUID");
    expect(() => parseImageRecord({
      version: 1, id, kind: "image", storage: "managed", mediaType: "image/png", relativePath: "outside.png", revision,
    })).toThrow("managed image location");

    const userId = randomUUID();
    const userMetaPath = `.meta/images/${userId}.json`;
    const userRelativePath = "figures/chart.png";
    await writeFile(join(root, userMetaPath), JSON.stringify({
      version: 1, id: userId, kind: "image", storage: "user", mediaType: "image/png", relativePath: userRelativePath, revision,
    }));
    const index = join(root, ".meta/images/index.json");
    await writeFile(index, "invalid JSON");
    const reopened = await ForestStore.open(root);
    expect(JSON.parse(await readFile(index, "utf8"))).toEqual({
      [relativePath]: { id, metaPath },
      [userRelativePath]: { id: userId, metaPath: userMetaPath },
    });
    expect(await reopened.readScreenshot(id)).toEqual(png);
    await expect(reopened.readScreenshot(userId)).rejects.toThrow("user image");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("migrates legacy screenshots with the same IDs and resumes writes interrupted before metadata", async () => {
  const root = await mkdtemp(join(tmpdir(), "drawbridge-legacy-image-"));
  try {
    await ForestStore.open(root);
    const legacyId = randomUUID();
    const interruptedId = randomUUID();
    await mkdir(join(root, ".meta/screenshots"));
    const legacyPath = join(root, ".meta/screenshots", legacyId + ".png");
    await writeFile(legacyPath, png);
    await writeFile(join(root, ".meta/image-store", interruptedId + ".png"), png);
    for (let attempt = 0; attempt < 2; attempt++) {
      const store = await ForestStore.open(root);
      expect(await store.readScreenshot(legacyId)).toEqual(png);
      expect(await store.readScreenshot(interruptedId)).toEqual(png);
      expect(await readFile(legacyPath)).toEqual(png);
    }
    const changed = Buffer.concat([png, Buffer.of(1)]);
    await writeFile(legacyPath, changed);
    await expect(ForestStore.open(root)).rejects.toThrow("different image content");
    expect(await readFile(legacyPath)).toEqual(changed);
    expect(await readFile(join(root, ".meta/image-store", legacyId + ".png"))).toEqual(png);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
