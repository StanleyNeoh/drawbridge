import { disk, mounted, native } from "./runtime";

export async function openExternal(url: string) {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("Unsupported external link.");
  if (native) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(parsed.href);
  } else {
    const link = document.createElement("a");
    link.href = parsed.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
  }
}

export async function reveal(root: string) {
  if (mounted(root)) await disk("reveal", root);
  else {
    const { exportLibrary } = await import("./library");
    await exportLibrary(root);
  }
}
