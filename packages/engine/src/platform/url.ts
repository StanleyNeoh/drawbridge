// Clipboard text is never a grant to read a native path. These URLs are made
// solely by the host for File objects it staged from a user paste.
export function fileURLToPath(uri: string) {
  const url = new URL(uri);
  const path = decodeURIComponent(url.pathname);
  if (url.protocol !== "file:" || url.host || !/^\/inbox\/[a-f0-9-]{36}\/[^/\\]+$/.test(path)) {
    throw new Error("Expected a user-selected file.");
  }
  return path;
}
