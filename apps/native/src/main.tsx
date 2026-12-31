/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { type as osType } from "@tauri-apps/plugin-os";
import type { ForestStorage } from "@drawbridge/core";
import { Workbench } from "@drawbridge/workbench";
import "@drawbridge/workbench/styles.css";
import { archivePayload } from "./transport";

const storage: Pick<ForestStorage, "load" | "exportFile"> = {
  async load() {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("load_forest"));
    return bytes.length ? bytes : null;
  },
  exportFile: bytes => invoke("export_forest", archivePayload(bytes, osType() === "android")),
};

createRoot(document.getElementById("root")!).render(<Workbench storage={storage} />);
