"use client";

import { Workbench } from "@drawbridge/workbench";

async function exportFile(bytes: Uint8Array, name: string) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/zip" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export default function App() {
  return <Workbench exportFile={exportFile} />;
}
