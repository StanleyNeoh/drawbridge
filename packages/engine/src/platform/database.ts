import { openDB, type DBSchema } from "idb";

export interface Entry {
  path: string;
  inode: string;
  mode: number;
  time: number;
  links: number;
  data?: Blob;
}

// Store small metadata records inline. Firefox can otherwise create and sync
// a separate file for every tiny JSON Blob, even in a single transaction.
const inlineLimit = 8 * 1024;
export type StoredEntry = Entry & { bytes?: ArrayBuffer };

interface LocalDatabase extends DBSchema {
  entries: { key: string; value: StoredEntry };
  secrets: { key: string; value: CryptoKey };
  settings: { key: string; value: unknown };
}

let connection: ReturnType<typeof connect> | undefined;

function connect() {
  return openDB<LocalDatabase>("drawbridge-workspace", 1, {
    upgrade(database) {
      database.createObjectStore("entries", { keyPath: "path" });
      database.createObjectStore("secrets");
      database.createObjectStore("settings");
    },
    blocking() {
      void connection?.then(database => database.close());
      connection = undefined;
    },
  });
}

export const database = () => connection ??= connect();

// IndexedDB automatically aborts a transaction for asynchronous request
// failures. A synchronous clone error can leave earlier writes queued, so
// abort explicitly and drain every pending request before allowing a retry.
export async function commitWrites(tx: { done: Promise<unknown>; abort(): void },
  enqueue: (writes: Promise<unknown>[]) => void | Promise<void>) {
  const writes = [tx.done];
  try {
    await enqueue(writes);
    await Promise.all(writes);
  } catch (error) {
    try { tx.abort(); } catch { /* The transaction already aborted. */ }
    await Promise.allSettled(writes);
    throw error;
  }
}

let blobs: Promise<boolean> | undefined;

async function checkBlobStorage() {
  const db = await database();
  const key = "blob-storage-test";
  try {
    await db.put("settings", new Blob(["1"]), key);
  } catch (error) {
    if (error instanceof DOMException && ["UnknownError", "DataCloneError"].includes(error.name)) return false;
    throw error;
  }
  await db.delete("settings", key);
  return true;
}

export async function storeEntries(items: Entry[]): Promise<StoredEntry[]> {
  if (!items.some(item => item.data)) return items;
  // Ephemeral WebKit profiles can persist ArrayBuffers but reject Blob values.
  if (items.some(item => item.data && item.data.size > inlineLimit)) {
    blobs ??= checkBlobStorage().catch(error => { blobs = undefined; throw error; });
  }
  const supportsBlobs = await blobs;
  // Complete the asynchronous reads before opening the atomic write transaction.
  return Promise.all(items.map(async item => {
    const { data, ...rest } = item;
    if (!data || (supportsBlobs && data.size > inlineLimit)) return item;
    return { ...rest, bytes: await data.arrayBuffer() };
  }));
}

export function readEntry({ bytes, ...item }: StoredEntry): Entry {
  return bytes ? { ...item, data: new Blob([bytes]) } : item;
}
