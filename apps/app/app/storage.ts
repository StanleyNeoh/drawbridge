import type { ForestStorage } from "@drawbridge/core";

type Snapshot = { revision: string; bytes: Uint8Array };

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("drawbridge-v2", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("forests");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

// The Workbench has its own file library. Only read the preview snapshot
// during migration and leave it available to the previous release.
export function browserStorage(): Pick<ForestStorage, "load" | "exportFile"> {
  return {
    async load() {
      const db = await open();
      try {
        const row = await new Promise<Snapshot | undefined>((resolve, reject) => {
          const read = db.transaction("forests").objectStore("forests").get("current");
          read.onerror = () => reject(read.error);
          read.onsuccess = () => resolve(read.result);
        });
        return row?.bytes ?? null;
      } finally {
        db.close();
      }
    },
    async exportFile(bytes, name) {
      const link = document.createElement("a");
      link.download = name;
      link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/zip" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    },
  };
}
