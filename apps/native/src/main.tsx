/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { type as osType } from "@tauri-apps/plugin-os";
import { Workbench } from "@drawbridge/workbench";
import "@drawbridge/workbench/styles.css";
import { archivePayload } from "./transport";

function exportFile(bytes: Uint8Array) {
  return invoke<void>("export_forest", archivePayload(bytes, osType() === "android"));
}

createRoot(document.getElementById("root")!).render(<Workbench exportFile={exportFile} />);
