import { invoke, isTauri } from "@tauri-apps/api/core";
import { type as platformName } from "@tauri-apps/plugin-os";

export const native = typeof window !== "undefined" && isTauri();
export const platform = native ? platformName() : "web";
export const mobile = platform === "android" || platform === "ios";
export const desktop = native && !mobile;

export function fileError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

export interface FileInfo {
  kind: "file" | "directory" | "link" | "other";
  ino: string; dev: string; size: number; mode: number; nlink: number;
  uid: number; gid: number; mtimeNs: string; ctimeNs: string;
}

export interface NativeRoot {
  id: string;
  name: string;
}

export const mounted = (path: string) => path.startsWith("/mounts/");

export function splitMount(path: string) {
  const [, directory, id, name, ...parts] = path.split("/");
  if (directory !== "mounts" || !id || !name || parts.some(part => !part || part === "." || part === "..")) {
    throw fileError("EINVAL", "Invalid Forest mount.");
  }
  return { id, name, path: parts.join("/") };
}

export async function disk<T>(action: string, target: string, options: {
  to?: string; value?: string; mode?: number; identity?: string;
} = {}): Promise<T> {
  const { id, name, path } = splitMount(target);
  const other = options.to ? splitMount(options.to) : undefined;
  if (other && other.id !== id) throw fileError("EXDEV", "Cannot move files between Forests.");
  try {
    return await invoke<T>("forest_disk", { operation: { ...options, action, id, name, path, to: other?.path } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && "message" in error) {
      throw fileError(String(error.code), String(error.message));
    }
    throw fileError("EIO", String(error));
  }
}
